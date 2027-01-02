"""On-demand personal forecast for an arbitrary FPL team ID -- the "anyone
can use this with their own team" entry point. A Vercel Python Function,
unlike every other forecast in this app (built once daily for this app's own
team and served as static JSON): this runs scripts/compute_forecast.py's
same build_pool_context()/build_personal_forecast() live, per request, for
whichever team ID is asked for.

Deliberately the *same* two functions the daily cron uses, not a lighter
substitute -- the whole point is that a guest's forecast comes from the
identical model as the owner's, not a cheaper one. What differs is only
where the squad-specific inputs (picks, entry, history) come from: the
owner's daily cron reads them off disk (committed by scripts/snapshot.py);
this fetches them live from FPL's public API for whatever team ID was asked
for, the same way src/lib/liveBlend.ts's /api/live and /api/league routes
already do for the owner's own team.

No persistence, no git commits: this never touches data/overrides/ or
writes anything back to the repo. That stays the owner-only path
(src/app/api/transfers/route.ts) -- a guest's transfer note has nowhere
safe to go, so guests don't get one.

Bundles engine/ (and therefore pandas/numpy, ~114MB) plus a gzipped copy of
the model data (data-deploy/, built by scripts/compress_deploy_data.py at
deploy time -- see that file's docstring for why the data has to be
compressed for this to fit Vercel's 250MB unzipped function size limit).
Decompresses into /tmp once per warm container, not per request.

NOT verified against a live Vercel deployment from this environment (no
Vercel access here) -- flagging the same things api/solve.py's own docstring
does: cold-start latency (this one imports pandas/numpy, so worse than
solve.py's), the data-deploy/ decompression actually working under Vercel's
read-only-except-/tmp filesystem, and the overall bundle size actually
landing under the limit in practice, not just in this sandbox's estimate.
"""

from __future__ import annotations

import gzip
import json
import time
import os
import shutil
import sys
import traceback
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlparse

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

import scripts.compute_forecast as compute_forecast  # noqa: E402
from engine.ratelimit import RateLimiter, client_ip, too_many_body  # noqa: E402

# Builds per visitor address per 10 minutes (CDN hits don't count; see engine/ratelimit.py).
# A person looking up their own team, then a friend's or two, uses a handful.
BUILD_LIMIT = RateLimiter(limit=20, window_s=600)

FPL = "https://fantasy.premierleague.com/api"
DEPLOY_DATA_DIR = Path(_ROOT) / "data-deploy"
SCRATCH_DATA_DIR = Path("/tmp/fplforecast-data")

# A container can be reused across requests (a "warm" Lambda) -- only
# decompress once per container, not once per request.
_decompressed = False

# build_pool_context() is team-agnostic (feature frame + fitted model +
# every player's pool projection) and measured ~8s locally -- by far the
# most expensive step here. It only changes when target_gw changes (once a
# gameweek, when the bundled model data itself is redeployed), so a warm
# container reuses it across every guest request instead of refitting the
# model from scratch each time. Keyed by target_gw so a stale cache from
# before a redeploy never survives past the gameweek it was built for.
_cached_pool_ctx: dict | None = None
_cached_pool_ctx_gw: int | None = None


def _get_pool_context(bootstrap: dict, target_gw: int) -> dict:
    """Vercel's Hobby-tier Functions get a hard 10s wall clock regardless of
    this app's own maxDuration config, and build_pool_context() alone is
    ~8s -- too tight against that, on top of the FPL API round trips below.
    The daily cron (scripts/compute_forecast.py's main()) already computes
    this exact team-agnostic context once a day for this app's own
    forecast, so the deploy bundle ships that run's pickled output
    (compute_forecast.load_cached_pool_context()) and this only refits the
    model live as a fallback -- a missing/stale/version-mismatched cache
    (see that function's own docstring), never a silent behavior change."""
    global _cached_pool_ctx, _cached_pool_ctx_gw
    if _cached_pool_ctx is not None and _cached_pool_ctx_gw == target_gw:
        return _cached_pool_ctx

    pool_ctx = compute_forecast.load_cached_pool_context(target_gw)
    if pool_ctx is None:
        pool_ctx = compute_forecast.build_pool_context(bootstrap, target_gw)

    _cached_pool_ctx = pool_ctx
    _cached_pool_ctx_gw = target_gw
    return _cached_pool_ctx


def _ensure_data_decompressed() -> None:
    global _decompressed
    if _decompressed and SCRATCH_DATA_DIR.exists():
        return
    if SCRATCH_DATA_DIR.exists():
        shutil.rmtree(SCRATCH_DATA_DIR)
    for gz_path in DEPLOY_DATA_DIR.rglob("*.gz"):
        rel = gz_path.relative_to(DEPLOY_DATA_DIR)
        out_path = SCRATCH_DATA_DIR / rel.with_suffix("")  # drop the trailing .gz
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with gzip.open(gz_path, "rb") as f_in, out_path.open("wb") as f_out:
            shutil.copyfileobj(f_in, f_out)
    compute_forecast.DATA_DIR = SCRATCH_DATA_DIR
    _decompressed = True


def _fpl_get(path: str, timeout: float = 15) -> dict:
    req = urllib.request.Request(f"{FPL}{path}", headers={"User-Agent": "gafferfpl-guest/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.loads(res.read())


# FPL answers 403 (or 429) when it decides to refuse requests from our host's address, which
# says nothing about the team asked for. That is reported as its own 503 so the app and the
# smoke check can tell it from a fault of ours.
FPL_REFUSED_CODES = (403, 429)
REFUSED_ERROR = "FPL refused the request from our server"
# Refusals come back at once; only retry while there is room in the function's 30 s limit
# (first try up to 15 s, then at most 1 s + 8 s more).
RETRY_ONLY_IF_FASTER_THAN_S = 8
RETRY_DELAY_S = 1
RETRY_TIMEOUT_S = 8


def _refused(exc: urllib.error.HTTPError) -> tuple[int, dict]:
    return 503, {"error": f"{REFUSED_ERROR} (HTTP {exc.code})", "fplRefused": True}


def _first_fpl_get(path: str) -> dict:
    """The first FPL call of a build, retried once after a second if FPL refuses it: a refusal
    is often a passing one. Only this call is retried, so a refused build never spends more
    than a few extra seconds."""
    started = time.monotonic()
    try:
        return _fpl_get(path)
    except urllib.error.HTTPError as exc:
        if exc.code not in FPL_REFUSED_CODES or time.monotonic() - started > RETRY_ONLY_IF_FASTER_THAN_S:
            raise
    time.sleep(RETRY_DELAY_S)
    return _fpl_get(path, timeout=RETRY_TIMEOUT_S)


def build_forecast_for_team(team_id: int) -> tuple[int, dict]:
    """(status, payload) -- mirrors api/solve.py's testable request/response
    split. Fetches this team's own squad/history live, then runs the exact
    same build_pool_context()/build_personal_forecast() the daily cron uses
    against this app's shared, already-committed model data."""
    _ensure_data_decompressed()

    bootstrap = compute_forecast.load_bootstrap()
    if bootstrap is None:
        return 503, {"error": "no bootstrap-static snapshot bundled with this deploy"}

    finished = [e for e in bootstrap.get("events", []) if e.get("finished")]
    if not finished:
        return 503, {"error": "no finished gameweek yet this season — nothing to forecast"}
    based_on_gw = max(e["id"] for e in finished)
    target_gw = compute_forecast.upcoming_gameweek(
        bootstrap, datetime.now(timezone.utc), fallback=based_on_gw + 1
    )

    def _fetch_gw_picks(gw: int) -> dict | None:
        # Best effort, inside a ~10s function budget: any failure (404, timeout,
        # bad JSON) falls back to the Free Hit squad rather than failing the build.
        try:
            return _fpl_get(f"/entry/{team_id}/event/{gw}/picks/", timeout=4)
        except Exception:  # noqa: BLE001
            return None

    def _fetch_transfers() -> list | None:
        # FPL selling prices need the team's transfer history; without it, today's prices (and the
        # bank note says so). Never let it fail the forecast.
        try:
            transfers = _fpl_get(f"/entry/{team_id}/transfers/", timeout=4)
            return transfers if isinstance(transfers, list) else None
        except Exception:  # noqa: BLE001
            return None

    # The week before the target is the live one (its deadline has passed);
    # target_gw - 1 rather than based_on_gw + 1, in case the bundled
    # bootstrap is a few days stale and more than one deadline has passed.
    live_gw = target_gw - 1

    # The team itself first (an unknown ID or a refusal stops here), then the rest side by side.
    fetches = ThreadPoolExecutor(max_workers=4)
    try:
        entry = _first_fpl_get(f"/entry/{team_id}/")
        history_call = fetches.submit(_fpl_get, f"/entry/{team_id}/history/")
        picks_call = fetches.submit(_fpl_get, f"/entry/{team_id}/event/{based_on_gw}/picks/")
        transfers_call = fetches.submit(_fetch_transfers)
        live_call = fetches.submit(_fetch_gw_picks, live_gw) if live_gw > based_on_gw else None
        history = history_call.result()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return 404, {"error": f"no FPL team found with ID {team_id}"}
        if exc.code in FPL_REFUSED_CODES:
            return _refused(exc)
        return 502, {"error": f"FPL API error: {exc}"}
    except urllib.error.URLError as exc:
        return 502, {"error": f"couldn't reach the FPL API: {exc}"}
    finally:
        fetches.shutdown(wait=False)  # takes no new work; the calls already under way carry on

    no_picks = {"error": f"team {team_id} has no picks recorded for GW{based_on_gw} yet"}
    try:
        picks_payload = picks_call.result()
    except urllib.error.HTTPError as exc:
        # The team exists (its entry loaded), so a 404 here means it didn't play that week:
        # it joined after it. That is the 422 the app words as "check back after the next
        # gameweek", not "FPL has no team with this ID".
        if exc.code == 404:
            return 422, no_picks
        if exc.code in FPL_REFUSED_CODES:
            return _refused(exc)
        return 502, {"error": f"FPL API error: {exc}"}
    except urllib.error.URLError as exc:
        return 502, {"error": f"couldn't reach the FPL API: {exc}"}

    picks = picks_payload.get("picks", [])
    entry_history = picks_payload.get("entry_history", {})
    if not picks:
        return 422, no_picks

    # Mid-gameweek (the next gameweek's deadline has passed but it hasn't
    # finished), that week's picks are already public and are the squad the
    # manager actually holds now -- with this week's transfers in it. Before
    # the deadline FPL answers 404 and the last finished week stands.
    squad_gw, squad_chip = based_on_gw, picks_payload.get("active_chip")
    squad_from_picks, squad_from_entry = picks, entry_history
    live = live_call.result() if live_call else None
    if live and live.get("picks"):
        squad_gw, squad_chip = live_gw, live.get("active_chip")
        squad_from_picks, squad_from_entry = live["picks"], live.get("entry_history", {})

    def _picks_for(gw: int) -> dict | None:
        # the finished week's picks are already in hand; don't fetch them twice
        return picks_payload if gw == based_on_gw else _fetch_gw_picks(gw)

    # After a Free Hit, FPL restores the pre-chip squad at the next deadline.
    squad_picks, squad_entry_history, reverted_from = compute_forecast.squad_after_free_hit(
        squad_gw, squad_chip, squad_from_picks, squad_from_entry, _picks_for
    )
    squad_ids = [p["element"] for p in squad_picks]

    pool_ctx = _get_pool_context(bootstrap, target_gw)
    extra_elements = _listings_for_unknown(squad_ids, pool_ctx["elementsById"])
    forecast = compute_forecast.build_personal_forecast(
        bootstrap,
        pool_ctx,
        based_on_gw,
        picks,
        entry_history,
        squad_ids,
        overrides_applied=0,  # a guest has nowhere to persist a transfer override
        season_history=history,
        # the out-of-sample record is scored on the app owner's squad, not this team's
        include_model_record=False,
        squad_picks=squad_picks,
        squad_entry_history=squad_entry_history,
        free_hit_reverted_from=(
            reverted_from if reverted_from is not None else (squad_gw if squad_gw != based_on_gw else None)
        ),
        extra_elements=extra_elements,
        transfers=transfers_call.result(),
    )
    forecast["teamName"] = entry.get("name")
    forecast["managerName"] = f"{entry.get('player_first_name', '')} {entry.get('player_last_name', '')}".strip()
    return 200, forecast


# FPL's own current listing for players the bundled data doesn't know, fetched only when a guest
# holds one, and kept for this warm instance: only the ids asked for, not all ~800. A failed fetch,
# or an id FPL's listing lacks too, is remembered for MISS_RETRY_S so a busy spell doesn't refetch
# the whole 1.8 MB listing on every request. A kept listing's price and news aren't refreshed until
# the instance restarts; the next nightly build replaces it with real data anyway.
_fresh_elements: dict[int, dict] = {}
_missed_until: dict[int, float] = {}
MISS_RETRY_S = 600


def _listings_for_unknown(squad_ids: list[int], known: dict, now: float | None = None) -> dict[int, dict]:
    """FPL's listing for each squad id the bundled bootstrap lacks: a player added after the
    nightly build (the January window). One fetch of bootstrap-static, best effort: if it fails,
    the build carries on and that player is left out, as before."""
    now = time.monotonic() if now is None else now
    unknown = [pid for pid in squad_ids if pid not in known]
    wanted = [pid for pid in unknown if pid not in _fresh_elements and _missed_until.get(pid, 0) <= now]
    if wanted:
        try:
            fresh = {e["id"]: e for e in _fpl_get("/bootstrap-static/", timeout=6).get("elements", [])}
        except Exception:  # noqa: BLE001 -- best effort inside the function's time budget
            fresh = {}
        for pid in wanted:
            if pid in fresh:
                _fresh_elements[pid] = fresh[pid]
            else:
                _missed_until[pid] = now + MISS_RETRY_S
    return {pid: _fresh_elements[pid] for pid in unknown if pid in _fresh_elements}


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        query = parse_qs(urlparse(self.path).query)
        raw_team_id = (query.get("teamId") or [""])[0]
        try:
            team_id = int(raw_team_id)
            if team_id <= 0:
                raise ValueError
        except ValueError:
            self._respond(400, {"error": "teamId must be a positive integer"})
            return

        allowed, retry_after = BUILD_LIMIT.check(client_ip(getattr(self, "headers", None) or {}))
        if not allowed:
            self._respond(429, too_many_body("forecast lookups"), retry_after=retry_after)
            return

        try:
            status, payload = build_forecast_for_team(team_id)
        except Exception:  # noqa: BLE001 -- an on-demand lookup should never 500 silently
            # The detail goes to the function log, not to an anonymous caller.
            traceback.print_exc(file=sys.stderr)
            self._respond(502, {"error": "forecast build failed — try again in a minute"})
            return
        self._respond(status, payload)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors_headers()
        self.end_headers()

    def _cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _respond(self, status: int, payload: dict, retry_after: int | None = None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        if retry_after:
            self.send_header("Retry-After", str(retry_after))
        if status == 200:
            self.send_header("Cache-Control", "public, s-maxage=900, stale-while-revalidate=3600")
        self._cors_headers()
        self.end_headers()
        self.wfile.write(body)
