"""Squad-anchored weekly view: your fifteen held players, each carrying the
model's projection and, on the planning table, any same-position pool player
that out-projects them at any price (R12, KTD4).

Thin CLI wrapper. It loads the latest snapshots from ``data/``, builds the
shared feature frame once, calls the pure ``engine/`` library for the pool
ranking and the per-player projections, and writes ``data/forecast/gwNN.json``.
"""

from __future__ import annotations

import json
import math
import os
import pickle
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from engine import baseline, model, newcomer
from engine.config import (
    EARLY_SEASON_GAP_RAMP,
    MEANINGFUL_UPGRADE_GAP,
    PAR_BUFFER_POINTS,
    PAR_BUFFER_PROVISIONAL_POINTS,
    PAR_MARGIN_MIN_GAMEWEEKS,
    POOL_HORIZON_WEEKS,
    PRIOR_ONLY_SEASONS,
    RANK_CALIBRATION_MIN_GAMEWEEKS,
    ROLLING_WINDOW,
    SETTLE_GAMEWEEK,
)
from engine.features import GONE_STATUSES, POSITIONS, build_feature_frame, team_fixtures
from engine.history import ColdStart, archive_rates_for, classify, load_history, season_rates
from engine.model import ModelContext
from engine.sell_price import selling_prices, with_card_sell_prices
from engine.optimise import (
    PlanWeek,
    derive_free_transfers,
    free_transfer_ledger,
    plan_transfers,
    solve_squad,
    with_held_rows,
)
from engine.scenario_shape import player_ref as _player_ref
from engine.scenario_shape import scenario_to_dict as _scenario_to_dict
from engine.scenario_shape import scenario_weeks as _scenario_weeks  # noqa: F401 -- tests reach it here
from engine.squad import (
    best_xi,
    floor_ceiling,
    window_points,
    window_points_by_gw,
    xi_floor_ceiling,
)
from engine.team_goals import team_goal_rate_table

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
TEAM_ID = os.environ.get("FPL_TEAM_ID", "1168513")  # config, not a login (R10)


def latest_file(subdir: str) -> Path | None:
    d = DATA_DIR / subdir
    if not d.exists():
        return None
    files = sorted(d.glob("*.json"))
    return files[-1] if files else None


def load_json(path: Path) -> dict:
    return json.loads(path.read_text())


def load_bootstrap() -> dict | None:
    path = latest_file("bootstrap-static")
    return load_json(path) if path else None


def _event_live_files() -> list[Path]:
    d = DATA_DIR / "event-live"
    if not d.exists():
        return []
    return sorted(d.glob("gw*.json"), key=lambda p: int(p.stem.removeprefix("gw")))


def load_event_live_history() -> list[dict]:
    """Current-season per-gameweek results, oldest first (KTD4)."""
    return [load_json(f) for f in _event_live_files()]


FORM_WINDOW = 5


def recent_form_by_id(window: int = FORM_WINDOW) -> dict[int, list[int | None]]:
    """Each player's points in the last ``window`` stored gameweeks, oldest
    first, with ``None`` where they didn't play (so a blank reads as a missed
    game, not a zero score). Feeds the little form bars on the pitch tokens."""
    history = load_event_live_history()[-window:]
    per_gw: list[dict[int, int | None]] = []
    for payload in history:
        gw_points: dict[int, int | None] = {}
        for el in payload.get("elements", []):
            stats = el.get("stats") or {}
            played = (stats.get("minutes") or 0) > 0
            gw_points[el["id"]] = stats.get("total_points") if played else None
        per_gw.append(gw_points)
    ids: set[int] = set().union(*per_gw) if per_gw else set()
    return {pid: [gw_points.get(pid) for gw_points in per_gw] for pid in ids}


def recent_detail_by_id(window: int = FORM_WINDOW) -> tuple[list[int], dict[int, dict]]:
    """The same gameweeks as ``recent_form_by_id``, with each player's minutes and the model's own
    projection for that week as frozen before its deadline (``data/predictions``, see
    scripts/log_predictions.py). Returns the gameweek numbers and, per player, ``minutes`` and
    ``expected`` lists aligned with them; ``None`` where the player didn't feature or no prediction
    was frozen for that week. Feeds the player sheet's "last five" stats."""
    files = _event_live_files()[-window:]
    gws = [int(f.stem.removeprefix("gw")) for f in files]
    minutes_by_gw: list[dict[int, int]] = []
    expected_by_gw: list[dict] = []
    for f, gw in zip(files, gws):
        payload = load_json(f)
        minutes_by_gw.append(
            {el["id"]: int((el.get("stats") or {}).get("minutes") or 0) for el in payload.get("elements", [])}
        )
        pred = DATA_DIR / "predictions" / f"gw{gw}.json"
        expected_by_gw.append((load_json(pred).get("model") or {}) if pred.exists() else {})
    ids: set[int] = set().union(*minutes_by_gw) if minutes_by_gw else set()
    out: dict[int, dict] = {}
    for pid in ids:
        exp = [e.get(str(pid)) for e in expected_by_gw]
        out[pid] = {
            "minutes": [m.get(pid) for m in minutes_by_gw],
            "expected": [round(float(v), 1) if isinstance(v, (int, float)) else None for v in exp],
        }
    return gws, out


def captain_history(elements_by_id: dict) -> list[dict]:
    """The owner's armband, week by week: who wore it (whoever FPL doubled, so the vice when the
    captain didn't play), what he scored, and the best scorer in that week's picked XI. Read from
    the finished weeks' public picks (``picks-<TEAM_ID>/gwN.json``) and ``event-live``. Owner only:
    a guest lookup fetches one week's picks, not the season's."""
    picks_dir = DATA_DIR / f"picks-{TEAM_ID}"
    if not picks_dir.exists():
        return []
    rows = []
    for f in sorted(picks_dir.glob("gw*.json"), key=lambda p: int(p.stem.removeprefix("gw"))):
        gw = int(f.stem.removeprefix("gw"))
        live = DATA_DIR / "event-live" / f"gw{gw}.json"
        if not live.exists():
            continue
        points = {
            el["id"]: int((el.get("stats") or {}).get("total_points") or 0)
            for el in load_json(live).get("elements", [])
        }
        picks = load_json(f).get("picks", [])
        xi = [p for p in picks if (p.get("position") or 99) <= 11]
        if not xi:
            continue
        armband = next((p for p in picks if (p.get("multiplier") or 0) > 1), None) or next(
            (p for p in picks if p.get("is_captain")), None
        )
        if armband is None:
            continue
        best = max(xi, key=lambda p: points.get(p["element"], 0))
        name = lambda pid: elements_by_id.get(pid, {}).get("web_name", f"#{pid}")  # noqa: E731
        rows.append(
            {
                "gameweek": gw,
                "captainId": armband["element"],
                "captain": name(armband["element"]),
                "captainPoints": points.get(armband["element"], 0),
                "multiplier": int(armband.get("multiplier") or 1),
                "bestId": best["element"],
                "best": name(best["element"]),
                "bestPoints": points.get(best["element"], 0),
            }
        )
    return rows


def load_fixtures() -> list[dict]:
    path = latest_file("fixtures")
    return load_json(path).get("fixtures", []) if path else []


def load_minutes_model() -> dict[str, dict]:
    path = latest_file("minutes-model")
    return load_json(path).get("predictions", {}) if path else {}


def load_entity_resolution() -> dict[str, dict]:
    path = latest_file("entity-resolution")
    return load_json(path).get("resolved", {}) if path else {}


def load_team_strength_seasons() -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for teams_file in sorted((DATA_DIR / "history").glob("*/teams.json")):
        payload = load_json(teams_file)
        if payload["season"] in PRIOR_ONLY_SEASONS:
            continue
        out[payload["season"]] = payload.get("teams", [])
    return out


def load_history_fixtures_seasons() -> dict[str, list[dict]]:
    """Every archived season's finished (and unfinished) fixtures, including
    the in-progress season -- the real-goals input to
    ``engine.team_goals.team_goal_rate_table`` (Phase 2, 2026-09-04 plan)."""
    out: dict[str, list[dict]] = {}
    for fixtures_file in sorted((DATA_DIR / "history").glob("*/fixtures.json")):
        payload = load_json(fixtures_file)
        if payload["season"] in PRIOR_ONLY_SEASONS:
            continue
        out[payload["season"]] = payload.get("fixtures", [])
    return out


def current_season_label(bootstrap: dict) -> str | None:
    """``"2026-27"`` from the season's first deadline -- the archive's naming."""
    events = bootstrap.get("events") or []
    if not events:
        return None
    year = int(events[0]["deadline_time"][:4])
    return f"{year}-{(year + 1) % 100:02d}"


def live_team_strength(bootstrap: dict) -> dict:
    """The team goal-rate table from every archived season plus this season's
    finished matches so far (the latest fixtures snapshot), so ratings move
    with this season's results and promoted teams aren't stuck at neutral --
    the same inputs the backtest replays with."""
    fixtures_by_season = load_history_fixtures_seasons()
    teams_by_season = load_team_strength_seasons()
    label = current_season_label(bootstrap)
    if label and label not in fixtures_by_season:
        fixtures_by_season[label] = [f for f in load_fixtures() if f.get("finished")]
        teams_by_season[label] = bootstrap.get("teams", [])
    return team_goal_rate_table(fixtures_by_season, teams_by_season)


def load_understat_seasons() -> dict[str, dict[str, list[dict]]]:
    out: dict[str, dict[str, list[dict]]] = {}
    for path in sorted((DATA_DIR / "understat").glob("*/*.json")):
        payload = load_json(path)
        out.setdefault(payload["league"], {})[payload["season"]] = payload.get("players", [])
    return out


def load_latest_picks() -> tuple[int, list[dict], dict] | None:
    picks_dir = DATA_DIR / f"picks-{TEAM_ID}"
    if not picks_dir.exists():
        return None
    gw_files = sorted(picks_dir.glob("gw*.json"), key=lambda p: int(p.stem.removeprefix("gw")))
    if not gw_files:
        return None
    latest = gw_files[-1]
    data = load_json(latest)
    gw = int(latest.stem.removeprefix("gw"))
    return gw, data.get("picks", []), data.get("entry_history", {})


def load_live_picks(gw: int) -> dict | None:
    """The gameweek-in-play picks scripts/snapshot.py saved, if any."""
    path = DATA_DIR / f"picks-{TEAM_ID}" / "live" / f"gw{gw}.json"
    return load_json(path) if path.exists() else None


def load_picks_snapshot(gw: int) -> dict | None:
    """The raw ``picks-<TEAM_ID>/gw<gw>.json`` snapshot, or None if absent."""
    path = DATA_DIR / f"picks-{TEAM_ID}" / f"gw{gw}.json"
    return load_json(path) if path.exists() else None


FREE_HIT_MAX_LOOKBACK = 3  # defensive bound; FPL never allows back-to-back Free Hits


def squad_after_free_hit(
    based_on_gw: int,
    active_chip: str | None,
    picks: list[dict],
    entry_history: dict,
    load_gw,
) -> tuple[list[dict], dict, int | None]:
    """The squad the manager actually holds going into the next deadline.

    A Free Hit squad lasts one gameweek: at the next deadline FPL hands back
    the squad (and bank) from the gameweek before the chip. So when
    ``based_on_gw`` was a Free Hit week, walk back to the last non-Free-Hit
    gameweek's picks. ``load_gw(gw)`` returns that gameweek's raw picks
    payload (``picks``, ``entry_history``, ``active_chip``) or None.

    Returns ``(squad_picks, squad_entry_history, reverted_from_gw)``;
    ``reverted_from_gw`` is the gameweek whose squad is used, or None when no
    reversion applied. If the earlier picks can't be loaded, falls back to
    the Free Hit picks (the old behaviour) rather than failing the build."""
    gw, chip = based_on_gw, active_chip
    squad_picks, squad_entry = picks, entry_history
    steps = 0
    while chip == "freehit" and gw > 1 and steps < FREE_HIT_MAX_LOOKBACK:
        gw -= 1
        steps += 1
        prev = load_gw(gw)
        if not prev or not prev.get("picks"):
            print(
                f"free hit: no GW{gw} picks to revert to -- using the GW{based_on_gw} Free Hit squad",
                file=sys.stderr,
            )
            return picks, entry_history, None
        squad_picks, squad_entry = prev["picks"], prev.get("entry_history", {})
        chip = prev.get("active_chip")
    if squad_picks is picks:
        return picks, entry_history, None
    return squad_picks, squad_entry, gw


def load_transfers() -> list[dict] | None:
    """The team's public transfer history (newest snapshot of ``/entry/{id}/transfers/``), for FPL
    selling prices; None when it hasn't been snapshotted yet."""
    d = DATA_DIR / f"transfers-{TEAM_ID}"
    files = sorted(d.glob("*.json")) if d.exists() else []
    if not files:
        return None
    payload = load_json(files[-1])
    rows = payload.get("transfers") if isinstance(payload, dict) else payload
    return rows if isinstance(rows, list) else None


def load_entry_history() -> dict:
    """The team's season history snapshot: per-gameweek points/rank/value under
    ``current`` and finished-season summaries under ``past``."""
    d = DATA_DIR / f"history-{TEAM_ID}"
    if not d.exists():
        return {}
    files = sorted(d.glob("*.json"))
    return load_json(files[-1]) if files else {}


def saved_before(override: dict, cutoff: str | None) -> bool:
    """True when a saved transfer predates ``cutoff`` (the deadline of the week in play), or
    has no ``savedAt`` at all (saved before it was recorded)."""
    if cutoff is None:
        return False
    saved = override.get("savedAt")
    if not saved:
        return True

    def utc(iso: str) -> datetime:  # a time with no zone is UTC, as the app reads it
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

    try:
        return utc(saved) < utc(cutoff)
    except (ValueError, TypeError):
        return True


def load_overrides(gw: int, cutoff: str | None = None) -> list[dict]:
    """Manual transfers recorded against ``gw``; ignored once picks have moved on.

    ``cutoff``: once the week in play's deadline has passed the squad is the one FPL locked in,
    so transfers saved before that deadline were plans for it -- already in the live squad if
    they were made, void if not. Only transfers saved since apply (to the next week)."""
    path = DATA_DIR / "overrides" / "transfers.json"
    if not path.exists():
        return []
    data = load_json(path)
    if data.get("basedOnGw") != gw:
        print(
            f"overrides: ignoring stale overrides (recorded for GW{data.get('basedOnGw')}, "
            f"picks are GW{gw})"
        )
        return []
    transfers = data.get("transfers", [])
    # the cutoff first, so a newer timed copy of a swap is the one dedupe keeps
    kept = [t for t in transfers if not saved_before(t, cutoff)]
    if len(kept) < len(transfers):
        print(f"overrides: dropping {len(transfers) - len(kept)} saved before the GW deadline that has passed ({cutoff})")
    return dedupe_overrides(kept)


def dedupe_overrides(overrides: list[dict]) -> list[dict]:
    """Drop repeats of an identical out/in pair -- a second one can never apply,
    its 'out' player is already gone (a double-clicked Save wrote three)."""
    seen: set[tuple] = set()
    out = []
    for override in overrides:
        key = (override.get("out"), override.get("in"))
        if key not in seen:
            seen.add(key)
            out.append(override)
    return out


def apply_overrides(squad_ids: list[int], overrides: list[dict]) -> list[int]:
    """Swap 'out' ids for 'in' ids. Not budget-checked -- a deferred risk."""
    ids = list(squad_ids)
    for override in overrides:
        if override["in"] in ids:
            # Already held -- e.g. mid-gameweek the live squad already has this
            # week's real transfers in it. Applying it would put him in twice.
            print(f"overrides: 'in' player {override['in']} already in the squad, skipping")
        elif override["out"] in ids:
            ids[ids.index(override["out"])] = override["in"]
        else:
            print(f"overrides: 'out' player {override['out']} not in current squad, skipping")
    return ids


def load_running_record() -> dict | None:
    """The out-of-sample summary, or ``None`` until at least one gameweek has
    actually been scored (an empty record reads as no record)."""
    path = DATA_DIR / "record" / "running.json"
    if not path.exists():
        return None
    summary = load_json(path).get("summary") or {}
    return summary if summary.get("gameweeksScored", 0) > 0 else None


def load_par_calibration_record() -> dict | None:
    """The par calibration summary (UB2, Part B), or ``None`` until at least
    one gameweek has been scored -- same shape as ``load_running_record``."""
    path = DATA_DIR / "record" / "par-calibration.json"
    if not path.exists():
        return None
    summary = load_json(path).get("summary") or {}
    return summary if summary.get("gameweeksScored", 0) > 0 else None


def load_residuals_by_position() -> dict:
    """Realised per-position projection error for the safety-score band
    (UA3, Part A). Missing file or a position with too little history is not
    an error -- ``engine.squad.floor_ceiling`` falls back to the provisional
    band on an empty or short list, never a crash."""
    path = DATA_DIR / "record" / "residuals.json"
    if not path.exists():
        return {}
    return load_json(path).get("byPosition") or {}


def _gw_model_vs_baseline(gw: int) -> dict | None:
    """This gameweek's row from the out-of-sample record: model/baseline XI
    points if it was scored, otherwise its status (``no_prediction``)."""
    path = DATA_DIR / "record" / "running.json"
    if not path.exists():
        return None
    for entry in load_json(path).get("entries", []):
        if entry.get("gameweek") != gw:
            continue
        if "modelPoints" in entry:
            return {
                "model": entry["modelPoints"],
                "baseline": entry["baselinePoints"],
                "delta": entry["delta"],
            }
        return {"status": entry.get("status", "pending")}
    return None


def load_top1k_record() -> dict[int, float]:
    """Gameweek -> the top 1k's average score (data/record/top1k.json, kept by
    scripts/score_predictions.py). Empty when the file is missing or unreadable."""
    path = DATA_DIR / "record" / "top1k.json"
    try:
        weeks = json.loads(path.read_text()).get("gameweeks") or {}
        return {int(gw): float(w["average"]) for gw, w in weeks.items() if isinstance(w, dict) and w.get("average") is not None}
    except (OSError, ValueError, TypeError, KeyError):
        return {}


def build_history(
    hist: dict,
    include_model_record: bool = True,
    events: list[dict] | None = None,
    top1k: dict[int, float] | None = None,
) -> dict | None:
    """The season-so-far record for the history view: one row per finished
    gameweek (points, bench, rank, hits, team value + the model/baseline row
    if scored) and a summary line per completed past season. With
    ``events`` (bootstrap's), each finished week also carries FPL's average
    and highest score, so the view can put each week against the field;
    with ``top1k`` (gameweek -> score), the top 1k's average too."""
    current = hist.get("current") or []
    past = hist.get("past") or []
    if not current and not past:
        return None
    field = {
        e.get("id"): e
        for e in (events or [])
        if e.get("finished") and isinstance(e.get("average_entry_score"), (int, float))
    }
    # FPL lists the week in play from its deadline, with the points so far. A rebuild during it would put
    # those in the season average, the worst week and the trophies, so it waits until the week is finished.
    in_play = {e.get("id") for e in (events or []) if not e.get("finished")}
    gameweeks = []
    for e in current:
        gw = e.get("event")
        if gw in in_play:
            continue
        row = (
            {
                "gameweek": gw,
                "points": e.get("points"),
                "benchPoints": e.get("points_on_bench"),
                "totalPoints": e.get("total_points"),
                "rank": e.get("rank"),
                "overallRank": e.get("overall_rank"),
                "transfers": e.get("event_transfers", 0),
                "hit": e.get("event_transfers_cost", 0),
                "teamValue": round((e.get("value") or 0) / 10, 1),
            }
        )
        if gw in field:
            row["average"] = field[gw]["average_entry_score"]
            if isinstance(field[gw].get("highest_score"), (int, float)):
                row["highest"] = field[gw]["highest_score"]
        if top1k and gw in top1k:
            row["top1k"] = top1k[gw]
        if include_model_record:
            # the out-of-sample record is the app owner's; a guest's rows omit it
            row["modelVsBaseline"] = _gw_model_vs_baseline(gw) if gw else None
        gameweeks.append(row)
    seasons = [
        {
            "season": p.get("season_name"),
            "totalPoints": p.get("total_points"),
            "rank": p.get("rank"),
        }
        for p in past
    ]
    return {"gameweeks": gameweeks, "seasons": seasons}


def last_gameweek_review(
    bootstrap: dict,
    elements_by_id: dict,
    based_on_gw: int,
    picks: list[dict],
    entry_history: dict,
    include_model_record: bool = True,
) -> dict | None:
    """The 'decide -> watch -> learn' card: how the held squad actually did in
    the most recent finished gameweek, plus the model-vs-baseline row once that
    gameweek has been scored. ``None`` until a finished gameweek's picks have
    been snapshotted.

    ``picks``/``entry_history`` are whatever the caller already loaded for
    ``based_on_gw`` (the squad-picks endpoint only ever returns the last
    *finished* gameweek's picks, so this is normally exactly the gameweek
    being reviewed) -- passed in rather than re-read from a TEAM_ID-keyed
    disk path, so this works the same whether that snapshot came from disk
    (the daily cron's own team) or a live fetch (an on-demand lookup for any
    team)."""
    finished = [e for e in bootstrap.get("events", []) if e.get("finished")]
    if not finished:
        return None
    event = max(finished, key=lambda e: e["id"])
    gw = event["id"]
    if gw != based_on_gw:
        # The picks snapshot hasn't caught up to the newly-finished gameweek
        # yet (a transient lag between a gameweek ending and the next
        # snapshot/fetch picking it up) -- nothing to review until it does.
        return None

    live_path = DATA_DIR / "event-live" / f"gw{gw}.json"
    actual_by_id: dict[int, int | None] = {}
    if live_path.exists():
        for el in load_json(live_path).get("elements", []):
            actual_by_id[el["id"]] = (el.get("stats") or {}).get("total_points")

    def _cap(flag: str) -> dict | None:
        pick = next((p for p in picks if p.get(flag)), None)
        if pick is None:
            return None
        el = elements_by_id.get(pick["element"], {})
        return {
            "webName": el.get("web_name", "???"),
            "actual": actual_by_id.get(pick["element"]),
            "multiplier": pick.get("multiplier", 2 if flag == "is_captain" else 1),
        }

    review = {
        "gameweek": gw,
        "dataChecked": bool(event.get("data_checked")),
        "xiPoints": entry_history.get("points"),  # net of hits, captain doubled
        "benchPoints": entry_history.get("points_on_bench"),
        "transfersCost": entry_history.get("event_transfers_cost", 0),
        "overallRank": entry_history.get("overall_rank"),
        "captain": _cap("is_captain"),
        "viceCaptain": _cap("is_vice_captain"),
    }
    if include_model_record:
        review["modelVsBaseline"] = _gw_model_vs_baseline(gw)
    return review


def _scout_risks(el: dict) -> list[dict]:
    """FPL's `scout_risks` list: forward-looking flags such as a one-yellow-
    card-from-a-ban warning (`suspension_risk`, no gameweek) or a loan clause
    that rules a player out of one fixture (`loan_ineligible`, with the
    gameweek). Only FPL's own wording is carried; entries without notes are
    dropped and nothing is inferred here."""
    out = []
    raw = el.get("scout_risks")
    if not isinstance(raw, list):
        return out
    for r in raw:
        # A malformed entry must never break the cron or a guest lookup.
        if not isinstance(r, dict):
            continue
        notes = r.get("notes")
        notes = notes.strip() if isinstance(notes, str) else ""
        if not notes:
            continue
        gw = r.get("gameweek")
        if gw is not None:
            try:
                gw = int(gw)
            except (TypeError, ValueError):
                continue
        kind = r.get("property")
        out.append({"kind": kind if isinstance(kind, str) and kind else "other", "gameweek": gw, "notes": notes})
    return out


def _price_change_info(el: dict) -> dict | None:
    """FPL's own price-movement fields for one player, carried as published.
    `price_change_percent` (a string, about -100..+100) is FPL's progress toward
    the next price change: near +100 a rise, near -100 a fall. `likelihood` is
    the coarse -5..+5 bucket on its first projection (offset 0). Nothing is
    predicted here. Returns None when the essentials are missing or malformed,
    so a bad entry never breaks the cron or a guest lookup."""

    def num(v):
        try:
            f = float(v)
        except (TypeError, ValueError):
            return None
        return f if math.isfinite(f) else None

    percent = num(el.get("price_change_percent"))
    if percent is None:
        return None
    # A calibrating or locked player's percent is not a usable signal.
    if el.get("price_change_calibrating") is True:
        return None
    locked = el.get("price_change_locked_until")
    if isinstance(locked, str) and locked:
        try:
            until = datetime.fromisoformat(locked.replace("Z", "+00:00"))
            if until.tzinfo is None:
                until = until.replace(tzinfo=timezone.utc)
            if until > datetime.now(timezone.utc):
                return None
        except ValueError:
            pass
    likelihood = None
    projections = el.get("price_change_projections")
    if isinstance(projections, list):
        for pr in projections:
            if isinstance(pr, dict) and num(pr.get("offset")) == 0:
                lk = num(pr.get("likelihood"))
                likelihood = int(lk) if lk is not None else None
                break
    hourly = num(el.get("price_change_hourly_rate"))
    change = num(el.get("cost_change_event"))
    t_in, t_out = num(el.get("transfers_in_event")), num(el.get("transfers_out_event"))
    return {
        "percent": round(percent, 1),
        "likelihood": likelihood,
        "hourlyRate": int(hourly) if hourly is not None else None,
        "changeThisGw": int(change) if change is not None else 0,  # tenths of GBP m, since the GW began
        "netTransfers": int(t_in - t_out) if t_in is not None and t_out is not None else None,
    }


def _availability_info(el: dict) -> dict:
    """FPL's own doubt signal -- status letter, the % chance of playing the
    next round it publishes for doubtful/returning players, and its news
    blurb. Separate from the model's `availabilityMultiplier` (which already
    folds this into projected points): this is for "is there an immediate
    risk this player doesn't play at all" at a glance, independent of xP."""
    return {
        "status": el.get("status", "a"),
        "chance": el.get("chance_of_playing_next_round"),
        "news": el.get("news") or None,
        "risks": _scout_risks(el),
    }


def _player_card(
    pid: int,
    elements_by_id: dict,
    teams_by_id: dict,
    form_by_id: dict[int, list[int | None]] | None = None,
    detail_by_id: dict[int, dict] | None = None,
) -> dict:
    el = elements_by_id.get(pid, {})
    detail = (detail_by_id or {}).get(pid) or {}
    return {
        # FPL's photo code (the headshot is served as <code>.png) and the last
        # few gameweeks' points, for the pitch tokens.
        "code": el.get("code"),
        "recentPoints": (form_by_id or {}).get(pid, []),
        "recentMinutes": detail.get("minutes", []),
        "recentExpected": detail.get("expected", []),
        "selectedByPercent": float(el.get("selected_by_percent") or 0),
        "id": pid,
        "webName": el.get("web_name", "???"),
        "team": teams_by_id.get(el.get("team"), "???"),
        "position": POSITIONS.get(el.get("element_type"), "???"),
        "elementType": el.get("element_type"),
        "price": round((el.get("now_cost") or 0) / 10, 1),
        "availability": _availability_info(el),
        "priceWatch": _price_change_info(el),
    }


def held_player_card(pid: int, elements_by_id: dict, extra_elements: dict, teams_by_id: dict) -> dict | None:
    """A squad card for a player the model has no data for: 0 xP, provisional (so never captain),
    flagged ``newToFpl`` so the app can say why. None when no FPL listing names him."""
    listing = elements_by_id if pid in elements_by_id else extra_elements
    if pid not in listing or listing[pid].get("element_type") not in POSITIONS:
        return None
    card = _player_card(pid, listing, teams_by_id)
    zero = {k: 0.0 for k in ("appearance", "goals", "assists", "cleanSheet", "bonus", "saves", "cards", "goalsConceded", "defensiveContribution")}
    card.update(
        sellPrice=card["price"],
        projectedPoints=0.0,
        windowPoints=0.0,
        provisional=True,
        rateSource="none",
        minutesRisk=False,
        opponents=[],
        newToFpl=True,
        breakdown={
            "availabilityMultiplier": 1.0, "components": zero, "expectedMinutes": 0.0, "minutesRisk": False,
            "opponents": [], "points": 0.0, "provisional": True, "rateSource": "none",
        },
        floorCeiling=None,
    )
    return card


def net_points(entry: dict) -> float:
    """A gameweek's points after any transfer hit: FPL's ``points`` is before
    it, but the overall rank counts what is left. The live tracker compares
    its own after-hit projection with fits made from this."""
    return entry["points"] - (entry.get("event_transfers_cost") or 0)


def par_margin(
    current: list[dict], events: list[dict], min_gameweeks: int = PAR_MARGIN_MIN_GAMEWEEKS
) -> tuple[float, bool]:
    """The manager's hold-rank margin: the median of ``own points − that
    gameweek's average`` over their completed gameweeks. Below ``min_gameweeks``
    of evidence it is ``0.0`` and the second return is ``True`` (provisional),
    so the live tracker shows the wider provisional buffer (KTD2)."""
    avg_by_event = {
        e.get("id"): e.get("average_entry_score")
        for e in events
        if e.get("finished") and e.get("average_entry_score") is not None
    }
    deltas = sorted(
        net_points(entry) - avg_by_event[entry["event"]]
        for entry in current
        if entry.get("event") in avg_by_event and entry.get("points") is not None
    )
    if len(deltas) < min_gameweeks:
        return 0.0, True
    mid = len(deltas) // 2
    median = deltas[mid] if len(deltas) % 2 else (deltas[mid - 1] + deltas[mid]) / 2
    return float(median), False


def rank_calibration(
    current: list[dict], events: list[dict], min_gameweeks: int = RANK_CALIBRATION_MIN_GAMEWEEKS
) -> dict | None:
    """A personal calibration for the live tracker's overall-rank estimate:
    FPL doesn't publish the live population's score distribution, so instead
    fit how *this* manager's own overall rank has moved with their score
    above/below the gameweek average -- log(rank) ~ a + b*(points - average)
    -- over their finished gameweeks (ordinary least squares, one predictor).
    Returns ``None`` until there's enough evidence for a stable fit; the
    client then estimates ``exp(intercept + slope * (live - liveAverage))``
    off a live gameweek's score."""
    avg_by_event = {
        e.get("id"): e.get("average_entry_score")
        for e in events
        if e.get("finished") and e.get("average_entry_score") is not None
    }
    points = [
        (net_points(entry) - avg_by_event[entry["event"]], math.log(entry["overall_rank"]))
        for entry in current
        if entry.get("event") in avg_by_event
        and entry.get("points") is not None
        and entry.get("overall_rank")
    ]
    if len(points) < min_gameweeks:
        return None

    n = len(points)
    mean_x = sum(x for x, _ in points) / n
    mean_y = sum(y for _, y in points) / n
    variance_x = sum((x - mean_x) ** 2 for x, _ in points)
    if variance_x == 0:
        return None  # every gameweek landed exactly on average -- no slope to fit
    slope = sum((x - mean_x) * (y - mean_y) for x, y in points) / variance_x
    intercept = mean_y - slope * mean_x

    last = max(current, key=lambda e: e.get("event") or 0)
    return {
        "slope": slope,
        "intercept": intercept,
        "sampleSize": n,
        "lastKnownRank": last.get("overall_rank"),
        "lastKnownEvent": last.get("event"),
        # The Live tab starts its rank estimate from the rank before the week being played. During a
        # week the last row is that week itself, still moving, so it needs the one before.
        "recentRanks": {
            str(e["event"]): e["overall_rank"]
            for e in sorted(current, key=lambda e: e.get("event") or 0)[-3:]
            if e.get("event") and e.get("overall_rank")
        },
    }


def effective_gap(target_gw: int) -> float:
    """The 5-GW gain a swap must clear to be surfaced as a recommendation.
    Raised early in the season, when two gameweeks of data can throw up a big
    but meaningless gap; back to ``MEANINGFUL_UPGRADE_GAP`` by ``SETTLE_GAMEWEEK``."""
    weeks_early = max(0, SETTLE_GAMEWEEK - target_gw)
    return MEANINGFUL_UPGRADE_GAP * (1 + EARLY_SEASON_GAP_RAMP * weeks_early)


def archive_rates(resolved_map: dict, history_frame) -> dict[int, dict]:
    """``{current_player_id: {rate: value}}`` from prior seasons -- the
    deepest slice of the model's per-90 rate blend. See
    ``engine.history.season_rates`` / ``archive_rates_for``."""
    links = {cid: entry.get("bySeason", {}) for cid, entry in resolved_map.items()}
    return archive_rates_for(links, season_rates(history_frame))


def upcoming_gameweek(bootstrap: dict, now: datetime, fallback: int) -> int:
    """The gameweek to forecast: the first whose deadline is still in the
    future, so the view rolls forward on its own as gameweeks pass."""
    for event in bootstrap.get("events", []):
        deadline = datetime.fromisoformat(event["deadline_time"].replace("Z", "+00:00"))
        if deadline > now:
            return event["id"]
    return fallback


def deadline_time_for_gw(bootstrap: dict, gw: int) -> str | None:
    """The ISO deadline for a specific gameweek, or None if that gameweek
    isn't in the bootstrap's events (shouldn't happen for the target
    gameweek, but this is display data -- never worth failing the whole
    forecast over). Feeds the deadline-day checklist's countdown."""
    for event in bootstrap.get("events", []):
        if event["id"] == gw:
            return event.get("deadline_time")
    return None


def _plan_week_to_dict(week: PlanWeek, pool_by_id: dict, target_gw: int) -> dict:
    xi_players = []
    week_xp = 0.0
    for pid in week.xi_ids:
        p = pool_by_id.get(pid, {})
        per_gw = p.get("perGameweek") or []
        xp = per_gw[week.target_offset] if week.target_offset < len(per_gw) else None
        opponents_by_gw = p.get("opponents") or []
        opponents = (
            opponents_by_gw[week.target_offset] if week.target_offset < len(opponents_by_gw) else []
        )
        is_captain = pid == week.captain_id
        xi_players.append(
            {
                "id": pid,
                "webName": p.get("webName"),
                "position": p.get("position"),
                "team": p.get("team"),
                "xp": xp,
                "opponents": opponents,
                "isCaptain": is_captain,
            }
        )
        if xp is not None:
            week_xp += xp * (2 if is_captain else 1)
    return {
        "targetGw": target_gw + week.target_offset,
        "feasible": week.feasible,
        "squad": week.squad_ids,
        "xi": xi_players,
        "transfersIn": [_player_ref(pid, pool_by_id) for pid in week.transfers_in],
        "transfersOut": [_player_ref(pid, pool_by_id) for pid in week.transfers_out],
        "hitCost": week.hit_cost,
        "ftBefore": week.ft_before,
        "ftAfter": week.ft_after,
        "bankAfter": week.bank_after,
        "weekXp": round(week_xp, 2),
    }


def compute_chip_status(
    bootstrap_chips: object, history_chips: object, target_gw: int
) -> list[dict] | None:
    """One row per chip *window* FPL's bootstrap-static ``chips`` list defines
    (2026/27: two of each of wildcard / freehit / bboost / 3xc, one for
    GW1-19 and one for GW20-38 -- read off the data, never assumed), marked
    against *this team's* played chips (``history_chips``, the FPL
    ``/entry/<id>/history/`` ``chips`` list of ``{name, event}``).

    Each row: ``{name, window: {start, stop}, used, availableNow,
    expiresGw}``. ``used``: this team played that chip inside the window
    (``number`` plays allowed per window, 1 in practice). ``availableNow``:
    unused and ``target_gw`` falls inside the window; ``expiresGw`` is the
    window's last gameweek.

    Returns ``None`` ("unknown") when either input isn't the expected shape,
    so a changed FPL schema shows as unknown instead of a guess."""
    if not isinstance(bootstrap_chips, list) or not bootstrap_chips:
        return None
    if not isinstance(history_chips, list):
        return None
    played: list[tuple[str, int]] = []
    for c in history_chips:
        if not isinstance(c, dict) or not isinstance(c.get("name"), str) or not isinstance(c.get("event"), int):
            return None
        played.append((c["name"].lower(), c["event"]))

    rows = []
    for c in bootstrap_chips:
        if not isinstance(c, dict):
            return None
        name, start, stop = c.get("name"), c.get("start_event"), c.get("stop_event")
        number = c.get("number", 1)
        if (
            not isinstance(name, str)
            or not isinstance(start, int)
            or not isinstance(stop, int)
            or not isinstance(number, int)
            or isinstance(start, bool)
            or isinstance(stop, bool)
            or start > stop
        ):
            return None
        name = name.lower()
        plays = sum(1 for n, ev in played if n == name and start <= ev <= stop)
        used = plays >= max(number, 1)
        rows.append(
            {
                "name": name,
                "window": {"start": start, "stop": stop},
                "used": used,
                "availableNow": (not used) and start <= target_gw <= stop,
                "expiresGw": stop,
            }
        )
    rows.sort(key=lambda r: (r["window"]["start"], r["name"]))
    return rows


def chip_available_now(chip_status: list[dict] | None, name: str) -> bool:
    """True only when a known window for ``name`` is open and unused."""
    return any(r["name"] == name and r["availableNow"] for r in chip_status or [])


def _keep_points(pool_by_id: dict, squad_ids: list[int], cards: dict, h: int) -> float | None:
    """Best XI + captain (counted twice, as in solve_squad) from the current 15
    in week offset ``h``, with no transfers. A held player missing from the
    pool (he has left) scores 0 but still fills his slot. None if a player's
    position can't be told."""
    rows = []
    for pid in squad_ids:
        p = pool_by_id.get(pid)
        if p is not None:
            per_gw = p.get("perGameweek") or []
            rows.append({"id": pid, "element_type": p["elementType"], "projected": per_gw[h] if h < len(per_gw) else 0.0})
            continue
        card = cards.get(pid) or {}
        if card.get("elementType") not in (1, 2, 3, 4):
            return None
        rows.append({"id": pid, "element_type": card["elementType"], "projected": 0.0})
    xi, _ = best_xi(rows)
    if not xi:
        return None
    return sum(r["projected"] for r in xi) + max(r["projected"] for r in xi)


def free_hit_by_week(
    pool: list[dict],
    squad_ids: list[int],
    total_budget: float,
    target_gw: int,
    *,
    cards: dict | None = None,
    last_gw: int | None = None,
) -> list[dict]:
    """What a Free Hit would add in each gameweek the pool projects, up to
    ``last_gw`` (the chip's last week) when given.

    For each week ``target_gw + h`` (h = 0 is the next deadline): the best
    Free Hit squad on the full budget (one solve), against the best XI +
    captain from your current 15 with no transfers (``_keep_points``; a
    player who has left scores 0). ``gain`` is the difference -- the points
    the chip buys that week. Both use today's prices and today's squad, so a
    later week's numbers assume no transfers in between. About 0.05 s a week."""
    horizon = min((len(p.get("perGameweek") or []) for p in pool), default=0)
    if last_gw is not None:
        horizon = min(horizon, max(0, last_gw - target_gw + 1))
    pool_by_id = {p["id"]: p for p in pool}
    out: list[dict] = []
    for h in range(horizon):
        shifted = [{**p, "perGameweek": p["perGameweek"][h:]} for p in pool]
        fh = solve_squad(shifted, held=[], bank=total_budget, free_transfers=0, horizon_gws=1, unlimited=True)
        keep = _keep_points(pool_by_id, squad_ids, cards or {}, h)
        if not fh.feasible or keep is None:
            continue
        out.append(
            {
                "gameweek": target_gw + h,
                "freeHitPoints": round(fh.points, 2),
                "keepPoints": round(keep, 2),
                "gain": round(fh.points - keep, 2),
            }
        )
    return out


def top_scenarios(ranked: list[dict], size: int = 3) -> list[dict]:
    """The best ``size`` scenarios, always including the no-transfer one: every
    other option's gain is measured against it."""
    top = ranked[:size]
    roll = next((s for s in ranked if not s["transfersOut"]), None)
    if roll is not None and roll not in top:
        top = [*top[: size - 1], roll]
    return top


def build_scenarios(
    pool: list[dict],
    squad_ids: list[int],
    bank: float,
    season_history: dict,
    target_gw: int,
    squad_cards: list[dict] | None = None,
    bootstrap_chips: list | None = None,
) -> dict:
    """The transfer-scenario / chip-optimiser block (2026-09-05 plan): 3
    horizons x 4 pinned transfer counts (k=0..3, KD7/"Solve count"), plus
    Free Hit (1 GW) and Wildcard (5 GW) full rebuilds, each solved once via
    ``engine.optimise.solve_squad`` over the full pool.

    ``pool`` excludes only players who have left (``GONE_STATUSES``), but a
    held squad player can be one of them -- the optimiser correctly sells
    them (they can't be in ``pool`` so can't be re-selected), and they show
    up in ``transfers_out``. ``squad_cards`` (built from the full squad regardless
    of availability) backs the display lookup for exactly that case."""
    # A held player who has left the league isn't in the pool; a 0-xP row
    # lets the solver keep him as a dead slot or sell him as a real
    # transfer that credits his sell price.
    pool = with_held_rows(pool, squad_ids, {c["id"]: c for c in squad_cards or []})
    # The solver budgets with a held row's sellPrice: take it from the squad card (FPL's selling
    # price when the transfer history is known), on copies, so the shared pool stays at today's price.
    pool = with_card_sell_prices(pool, squad_ids, squad_cards)
    pool_by_id = {p["id"]: p for p in pool}
    for card in squad_cards or []:
        pool_by_id.setdefault(card["id"], card)
    current = season_history.get("current") or []
    chips = season_history.get("chips") or []
    ft_value, ft_derivation = derive_free_transfers(current, chips, target_gw)
    _, ft_ledger, _ = free_transfer_ledger(current, chips, target_gw)  # the rows behind ft_value

    chip_status = compute_chip_status(bootstrap_chips, season_history.get("chips"), target_gw)
    # Unknown chip rules/history -> offer neither chip scenario rather than
    # guess one is available.
    chips_available = {
        "freeHit": chip_available_now(chip_status, "freehit"),
        "wildcard": chip_available_now(chip_status, "wildcard"),
    }

    total_budget = bank + sum(
        pool_by_id[pid]["sellPrice"] for pid in squad_ids if pid in pool_by_id
    )

    by_horizon: dict[str, list[dict]] = {}
    for horizon in (1, 3, 5):
        scenarios_for_horizon = []
        for k in range(4):
            result = solve_squad(
                pool,
                held=squad_ids,
                bank=bank,
                free_transfers=ft_value,
                horizon_gws=horizon,
                max_transfers=k,
            )
            if result.feasible:
                scenarios_for_horizon.append(_scenario_to_dict(result, pool_by_id, target_gw))
        scenarios_for_horizon.sort(key=lambda s: s["netPoints"], reverse=True)
        by_horizon[str(horizon)] = top_scenarios(scenarios_for_horizon)

    def rebuild(horizon: int) -> dict | None:
        """The best whole new squad over ``horizon`` gameweeks."""
        result = solve_squad(
            pool, held=[], bank=total_budget, free_transfers=0, horizon_gws=horizon, unlimited=True
        )
        return _scenario_to_dict(result, pool_by_id, target_gw) if result.feasible else None

    # a Free Hit and a one-week Wildcard are the same squad: solved once
    one_week = rebuild(1) if any(chips_available.values()) else None
    free_hit = one_week if chips_available["freeHit"] else None

    fh_last = next(
        (r.get("expiresGw") for r in chip_status or [] if r["name"] == "freehit" and r["availableNow"]), None
    )
    free_hit_weeks = (
        free_hit_by_week(
            pool, squad_ids, total_budget, target_gw,
            cards={c["id"]: c for c in squad_cards or []}, last_gw=fh_last,
        )
        if chips_available["freeHit"]
        else None
    )

    # Wildcard, unlike Free Hit, is a permanent squad -- solved at each of
    # 1/3/5/7 horizons (rather than once at a fixed length) so the horizon
    # toggle picks an actually-different, horizon-optimal squad, not just a
    # slice of the longest one. 7 GWs is Wildcard-only (not offered for the
    # pinned-transfer-count byHorizon scenarios above): a Wildcard rebuild
    # has no held squad to price against, so it stays a single ILP solve at
    # any horizon, while a longer pinned-transfer horizon would need the
    # multi-week planner's chained-week approach instead of blowing up this
    # one-shot solve's variable count.
    wildcard_by_horizon: dict[str, dict] = {}
    if chips_available["wildcard"]:
        for horizon in (1, 3, 5, 7):
            squad = one_week if horizon == 1 else rebuild(horizon)
            if squad:
                wildcard_by_horizon[str(horizon)] = squad

    # A week-by-week transfer plan (KTD-plan): unlike byHorizon's single
    # up-front decision, this lets FT get spent unevenly across the window
    # (e.g. 1 transfer this week, bank the rest, 2 next week) -- see
    # ``engine.optimise.plan_transfers`` for the chaining/approximations.
    plan_weeks = plan_transfers(pool, held=squad_ids, bank=bank, free_transfers=ft_value, weeks=5)
    plan = [_plan_week_to_dict(w, pool_by_id, target_gw) for w in plan_weeks]

    return {
        "freeTransfers": {"value": ft_value, "derivation": ft_derivation, "weeks": ft_ledger},
        "chipsAvailable": chips_available,
        "byHorizon": by_horizon,
        "freeHit": free_hit,
        "freeHitWeeks": free_hit_weeks,
        "wildcard": wildcard_by_horizon if wildcard_by_horizon else None,
        "plan": plan,
    }


# Bumped whenever build_pool_context()'s return shape or any pickled
# object's class layout changes -- api/forecast.py's loader refuses a
# pickle stamped with a different version instead of risking a confusing
# unpickle error (or worse, a silently wrong object) from a stale artifact
# left over from before a code change.
POOL_CONTEXT_FORMAT_VERSION = 1


def pool_context_cache_path(target_gw: int) -> Path:
    return DATA_DIR / "pool-context" / f"gw{target_gw}.pkl"


# How many gameweeks of pool context to keep: the target week, plus the one
# after it. Between a deadline and the next nightly run a guest's target is
# already the following week; without its cache, api/forecast.py rebuilds
# it live (~8 s, close to the function's time budget).
POOL_CONTEXT_WEEKS_KEPT = 2


def save_pool_context(pool_ctx: dict, target_gw: int, keep_from: int | None = None) -> Path:
    """Pickles build_pool_context()'s output (the ~8s-to-compute, team-
    agnostic model fit + pool projection) so api/forecast.py's on-demand
    per-team lookups can load it instead of refitting the model on every
    request -- see that file's own docstring for why request-time latency
    matters there. Only ever read back by the exact same codebase (this
    repo's own Vercel Function), so pickling is fine here even though it
    isn't a format meant for external consumption."""
    import numpy
    import pandas

    path = pool_context_cache_path(target_gw)
    path.parent.mkdir(parents=True, exist_ok=True)
    # Keep only gameweeks keep_from .. keep_from + POOL_CONTEXT_WEEKS_KEPT - 1
    # (keep_from defaults to this one); anything older is stale. The
    # compress-deploy-data passes ship every .pkl left here.
    first = target_gw if keep_from is None else keep_from
    keep = {pool_context_cache_path(gw) for gw in range(first, first + POOL_CONTEXT_WEEKS_KEPT)}
    keep.add(path)
    for stale in path.parent.glob("gw*.pkl"):
        if stale not in keep:
            stale.unlink()
    payload = {
        "formatVersion": POOL_CONTEXT_FORMAT_VERSION,
        "pandasVersion": pandas.__version__,
        "numpyVersion": numpy.__version__,
        "poolCtx": pool_ctx,
    }
    path.write_bytes(pickle.dumps(payload, protocol=pickle.HIGHEST_PROTOCOL))
    return path


def load_cached_pool_context(target_gw: int) -> dict | None:
    """The api/forecast.py-side counterpart to save_pool_context(). Returns
    None (never raises) on anything unexpected -- a missing file, a version
    mismatch, a pickle from a different pandas/numpy build, a corrupt
    read -- so a bad or stale cache always just falls back to the slower
    live build_pool_context() rather than breaking a guest's lookup."""
    import numpy
    import pandas

    path = pool_context_cache_path(target_gw)
    try:
        payload = pickle.loads(path.read_bytes())
    except (FileNotFoundError, pickle.UnpicklingError, EOFError, AttributeError, ImportError):
        return None
    if (
        payload.get("formatVersion") != POOL_CONTEXT_FORMAT_VERSION
        or payload.get("pandasVersion") != pandas.__version__
        or payload.get("numpyVersion") != numpy.__version__
    ):
        return None
    pool_ctx = payload.get("poolCtx")
    if not isinstance(pool_ctx, dict) or pool_ctx.get("targetGw") != target_gw:
        return None
    return pool_ctx


def build_model_inputs(bootstrap: dict, target_gw: int) -> tuple[pd.DataFrame, ModelContext]:
    """The feature row per player and the model context behind every projection
    for ``target_gw``. The forecast and the track record's frozen predictions
    (scripts/log_predictions.py) both use this, so the record scores what the
    app showed."""
    elements_by_id = {el["id"]: el for el in bootstrap["elements"]}
    teams_by_id = {t["id"]: t["short_name"] for t in bootstrap["teams"]}

    resolved_map = load_entity_resolution()
    archive = load_history(DATA_DIR)

    def is_cold_start(pid: int) -> bool:
        return isinstance(classify(pid, resolved_map, archive.frame), ColdStart)

    cold_start_ids = {el["id"] for el in bootstrap["elements"] if is_cold_start(el["id"])}
    nc_rates = newcomer.newcomer_rates(
        bootstrap["elements"],
        cold_start_ids,
        newcomer.understat_index(load_understat_seasons()),
        newcomer.price_curve(bootstrap["elements"]),
    )

    feature_frame = build_feature_frame(
        bootstrap["elements"],
        load_event_live_history(),
        is_cold_start,
        ROLLING_WINDOW,
        archive_rates=archive_rates(resolved_map, archive.frame),
        newcomer_rates=nc_rates,
    )

    ctx = ModelContext(
        fixtures=load_fixtures(),
        minutes_model=load_minutes_model(),
        elements_by_id=elements_by_id,
        teams_by_id=teams_by_id,
        team_strength=live_team_strength(bootstrap),
        availability_gw=target_gw,
        deadlines_by_gw={e["id"]: e.get("deadline_time") for e in bootstrap.get("events", [])},
    )
    return feature_frame, ctx


def build_pool_context(bootstrap: dict, target_gw: int) -> dict:
    """Everything a personal forecast needs that has nothing to do with
    *which* team is asking: the shared feature frame, the fitted model
    context, every available player's multi-gameweek pool projection.
    Computed once (daily, for the pre-cached default view) or on demand (for
    an arbitrary team ID) -- either way, this is the one place that decides
    what the model thinks of every player, so every forecast this app ever
    shows -- yours or a lookup for someone else's team -- comes from the
    exact same run of it."""
    gap_bar = effective_gap(target_gw)

    feature_frame, ctx = build_model_inputs(bootstrap, target_gw)
    elements_by_id, teams_by_id = ctx.elements_by_id, ctx.teams_by_id

    def model_fn(row, gw):
        return model.project(row, gw, ctx)

    def baseline_fn(row, _gw):
        return baseline.project(row)

    model_window = window_points(feature_frame, model_fn, target_gw)
    # Pool players carry POOL_HORIZON_WEEKS of projections (currently more
    # than ROLLING_WINDOW) so the Wildcard optimiser can solve out to its
    # longest horizon; every other rolling-window use in this file (squad
    # cards' windowPoints, the GW rail, xiFloorCeiling) stays at the
    # unchanged 5-week ROLLING_WINDOW below.
    model_window_by_gw = window_points_by_gw(
        feature_frame, model_fn, target_gw, window=POOL_HORIZON_WEEKS
    )
    baseline_window = window_points(feature_frame, baseline_fn, target_gw)

    minutes_risk_by_id = {
        pid: model.minutes_risk_flag(row, ctx) for pid, row in feature_frame.iterrows()
    }
    # The pool drops only players who have left (GONE_STATUSES: loaned /
    # transferred out, not in the squad). Injured, suspended and doubtful
    # players stay in: availability_multiplier zeroes them up to their
    # return (dated from FPL's news, or UNKNOWN_RETURN_WEEKS when undated). Excluding them
    # here would double-penalise a short absence and stop the optimiser
    # (engine/optimise.py) from ever keeping or planning around them, since
    # they'd never be a candidate variable.
    pool_ids = [
        pid
        for pid in feature_frame.index
        if elements_by_id.get(pid, {}).get("status") not in GONE_STATUSES
    ]

    # Whole-pool POOL_HORIZON_WEEKS-gameweek projections for the pre-deadline
    # planning table (R9, R10, R14) and the optimiser. Opponent legs come
    # straight from the fixture list -- no per-pool-player model evaluation
    # (KTD3).
    def _pool_opponents(club_team_id: int) -> list[list[dict]]:
        legs_by_gw: list[list[dict]] = []
        for gw in range(target_gw, target_gw + POOL_HORIZON_WEEKS):
            legs = team_fixtures(club_team_id, gw, ctx.fixtures)
            legs_by_gw.append(
                [
                    {
                        "team": teams_by_id.get(leg["opponent"], "???"),
                        "wasHome": leg["was_home"],
                        "fdrRating": leg["difficulty"],
                    }
                    for leg in legs
                ]
            )
        return legs_by_gw

    form_by_id = recent_form_by_id()
    recent_gws, detail_by_id = recent_detail_by_id()
    pool = []
    for pid in pool_ids:
        el = elements_by_id.get(pid, {})
        per_gw = model_window_by_gw.get(pid)
        if per_gw is None:
            continue
        # Target-gameweek-only component breakdown for every pool player, not
        # just the held squad -- lets the live tracker project a league
        # entry's arbitrary picks with the same decay math as your own squad
        # (KTD: "league view", 2026-09-05 follow-up).
        components = None
        if pid in feature_frame.index:
            components = model.project_detail(feature_frame.loc[pid], target_gw, ctx).get(
                "components"
            )
        pool.append(
            {
                "id": pid,
                "webName": el.get("web_name", "???"),
                "team": teams_by_id.get(el.get("team"), "???"),
                "elementType": el.get("element_type"),
                "position": POSITIONS.get(el.get("element_type"), "???"),
                "price": round((el.get("now_cost") or 0) / 10, 1),
                # No purchase-price data is public; sellPrice assumes bought at
                # today's price, same as the squad cards' sellPrice (KD in the
                # 2026-09-05 transfer-scenarios plan's "Open Questions").
                "sellPrice": round((el.get("now_cost") or 0) / 10, 1),
                "selectedByPercent": float(el.get("selected_by_percent") or 0),
                "form": float(el.get("form") or 0),
                "code": el.get("code"),
                "recentPoints": form_by_id.get(pid, []),
                "recentMinutes": (detail_by_id.get(pid) or {}).get("minutes", []),
                "recentExpected": (detail_by_id.get(pid) or {}).get("expected", []),
                "priceWatch": _price_change_info(el),
                "perGameweek": [round(v, 2) for v in per_gw],
                "total": round(sum(per_gw), 2),
                "opponents": _pool_opponents(el.get("team")),
                "availability": _availability_info(el),
                "components": components,
            }
        )

    residuals_by_position = load_residuals_by_position()

    return {
        "targetGw": target_gw,
        "gapBar": gap_bar,
        "elementsById": elements_by_id,
        "teamsById": teams_by_id,
        "featureFrame": feature_frame,
        "ctx": ctx,
        "modelWindow": model_window,
        "baselineWindow": baseline_window,
        "minutesRiskById": minutes_risk_by_id,
        "residualsByPosition": residuals_by_position,
        "recentGameweeks": recent_gws,
        "pool": pool,
    }


def build_personal_forecast(
    bootstrap: dict,
    pool_ctx: dict,
    based_on_gw: int,
    picks: list[dict],
    entry_history: dict,
    squad_ids: list[int],
    overrides_applied: int = 0,
    overrides_cutoff: str | None = None,
    season_history: dict | None = None,
    include_model_record: bool = True,
    squad_picks: list[dict] | None = None,
    squad_entry_history: dict | None = None,
    free_hit_reverted_from: int | None = None,
    extra_elements: dict | None = None,
    transfers: list[dict] | None = None,
) -> dict:
    """The team-specific half: given one manager's held squad (and their own
    season history, for the par-score/rank calibration), build the full
    forecast -- squad cards, captain, XI/bench, chip scenarios -- against the
    shared ``pool_ctx``. This is the only part of the pipeline that differs
    manager to manager; ``pool_ctx`` (and therefore every player's own
    projection) is identical whoever's asking."""
    target_gw = pool_ctx["targetGw"]
    gap_bar = pool_ctx["gapBar"]
    elements_by_id = pool_ctx["elementsById"]
    teams_by_id = pool_ctx["teamsById"]
    feature_frame = pool_ctx["featureFrame"]
    ctx = pool_ctx["ctx"]
    model_window = pool_ctx["modelWindow"]
    baseline_window = pool_ctx["baselineWindow"]
    minutes_risk_by_id = pool_ctx["minutesRiskById"]
    residuals_by_position = pool_ctx["residualsByPosition"]
    pool = pool_ctx["pool"]
    season_history = season_history or {}
    form_by_id = recent_form_by_id()
    recent_gws, detail_by_id = recent_detail_by_id()

    # ``picks``/``entry_history`` are the based-on gameweek's own (reviewed in
    # lastGameweek). ``squad_picks``/``squad_entry_history`` are the squad held
    # going into the next deadline -- different only after a Free Hit, when
    # FPL hands back the pre-chip squad and bank (see squad_after_free_hit).
    squad_picks = picks if squad_picks is None else squad_picks
    squad_entry_history = entry_history if squad_entry_history is None else squad_entry_history
    bank = round((squad_entry_history.get("bank") or 0) / 10, 1)
    # FPL selling prices from the manager's transfer history (purchase price + half of any rise);
    # empty without a history, when each card falls back to today's price and the bank note says so.
    # Only players FPL actually holds: a player added by a saved (not yet made) transfer has no buy
    # on record and would otherwise be read as held since GW1; he sells at today's price.
    fpl_held = [p["element"] for p in squad_picks if p.get("element") in set(squad_ids)]
    # A team that joined after GW1 bought its first squad at that week's prices, which no endpoint
    # keeps: its first gameweek is the earliest row of its season history.
    played = [r.get("event") for r in (season_history or {}).get("current") or [] if r.get("event")]
    started_event = min(played) if played else 1
    sell_by_id = selling_prices(fpl_held, transfers, elements_by_id, started_event)

    # Your squad is the anchor: the fifteen held players, each with the model's
    # projection; the planning table (poolUpgrades below) is the sole upgrade
    # surface (KD4/KTD8).
    players: list[dict] = []
    squad_window_total = 0.0
    for pid in squad_ids:
        if pid not in feature_frame.index:
            # Not in the model's data: a player FPL added after the bundled data was built (the
            # January window), bought before tonight's rebuild. He is still one of the 15, so show
            # him, at 0 xP and never captain, from FPL's fresh listing (``extra_elements``) when
            # the caller has it. Without any listing at all there is nothing to show him with.
            held = held_player_card(pid, elements_by_id, extra_elements or {}, teams_by_id)
            if held is not None:
                if pid in sell_by_id:
                    held["sellPrice"] = sell_by_id[pid]
                players.append(held)
            continue
        detail = model.project_detail(feature_frame.loc[pid], target_gw, ctx)
        card = _player_card(pid, elements_by_id, teams_by_id, form_by_id, detail_by_id)
        sell_price = sell_by_id.get(pid, card["price"])  # without a transfer history: today's price
        card["sellPrice"] = sell_price
        card["projectedPoints"] = detail.get("points")
        card["windowPoints"] = round(model_window[pid], 2) if model_window.get(pid) is not None else None
        card["provisional"] = detail.get("provisional", False)
        card["rateSource"] = detail.get("rateSource", "history")
        card["minutesRisk"] = bool(minutes_risk_by_id.get(pid, False))
        card["opponents"] = detail["opponents"]
        card["breakdown"] = detail
        card["floorCeiling"] = floor_ceiling(
            card["projectedPoints"], card["elementType"], residuals_by_position
        )
        players.append(card)

        if model_window.get(pid) is not None:
            squad_window_total += model_window[pid]

    for card in players:
        card["isCaptain"] = False
        card["isViceCaptain"] = False

    # Captain / vice on the single upcoming gameweek. A provisional player (no
    # PL history, projection is a prior) is never handed the armband.
    ranked = sorted(
        (c for c in players if not c["provisional"] and c["projectedPoints"] is not None),
        key=lambda c: c["projectedPoints"],
        reverse=True,
    )
    captain = ranked[0] if ranked else None
    vice = ranked[1] if len(ranked) > 1 else None
    if captain is not None:
        captain["isCaptain"] = True
    if vice is not None:
        vice["isViceCaptain"] = True

    captain_edge = None
    if captain is not None and vice is not None:
        delta = captain["projectedPoints"] - vice["projectedPoints"]
        label = "coin-flip" if delta < 0.5 else "slight edge" if delta < 1.5 else "clear edge"
        captain_edge = {"points": round(delta, 2), "label": label}

    # Recommended XI vs bench for the upcoming gameweek (KTD8-style: a direct
    # projection of the held squad, best legal formation by projected points).
    xi_input = [
        {
            "id": c["id"],
            "element_type": c["elementType"] or 4,
            "projected": c["projectedPoints"] if c["projectedPoints"] is not None else -1.0,
        }
        for c in players
    ]
    starting, bench = best_xi(xi_input)
    starting_ids = [p["id"] for p in starting]
    bench_ids = [p["id"] for p in bench]
    for c in players:
        c["role"] = "start" if c["id"] in starting_ids else "bench"

    # XI-level safety band (UA3): the starting XI's projections, captain
    # doubled, aggregated via sqrt(sum of variance) (KDA3) rather than a naive
    # sum of each player's range.
    card_by_id_for_band = {c["id"]: c for c in players}
    xi_band_input = [
        {
            "projected": card_by_id_for_band[i]["projectedPoints"] or 0.0,
            "elementType": card_by_id_for_band[i]["elementType"] or 4,
            "multiplier": 2 if captain is not None and i == captain["id"] else 1,
        }
        for i in starting_ids
        if i in card_by_id_for_band
    ]
    xi_floor_ceiling_band = xi_floor_ceiling(xi_band_input, residuals_by_position)

    # Headline: what this XI is projected to score next gameweek, captain
    # doubled -- and how that compares to leaving last week's XI untouched and
    # to the lineup the composite baseline would pick from the same fifteen.
    card_by_id = {c["id"]: c for c in players}

    def _xi_points(ids, captain_id) -> float:
        total = sum((card_by_id[i]["projectedPoints"] or 0.0) for i in ids if i in card_by_id)
        cap = card_by_id.get(captain_id)
        if cap and cap["projectedPoints"]:
            total += cap["projectedPoints"]  # the captain's points count twice
        return total

    model_xi_points = _xi_points(starting_ids, captain["id"] if captain else None)

    prev_start_ids = [p["element"] for p in squad_picks if p.get("position", 99) <= 11]
    prev_captain_id = next((p["element"] for p in squad_picks if p.get("is_captain")), None)
    no_change_points = _xi_points(prev_start_ids or starting_ids, prev_captain_id)

    bl_starting, bl_bench = best_xi(
        [
            {
                "id": c["id"],
                "element_type": c["elementType"] or 4,
                "projected": baseline_window.get(c["id"]) or -1.0,
            }
            for c in players
        ]
    )
    bl_start_ids = [p["id"] for p in bl_starting]
    bl_bench_ids = [p["id"] for p in bl_bench]
    bl_captain_id = max(
        bl_start_ids, key=lambda i: baseline_window.get(i) or -1e9, default=None
    )
    baseline_xi_points = _xi_points(bl_start_ids, bl_captain_id)

    # "Your XI": last week's lineup, untouched -- the do-nothing baseline the
    # toggle lets you compare the model's and the composite's picks against.
    your_start_ids = [i for i in prev_start_ids if i in card_by_id]
    your_bench_ids = [i for i in squad_ids if i in card_by_id and i not in your_start_ids]
    if len(your_start_ids) != 11:  # picks missing / overridden -- fall back
        your_start_ids, your_bench_ids = starting_ids, bench_ids
        your_captain_id = captain["id"] if captain else None
    else:
        your_captain_id = prev_captain_id

    next_gw = {
        "points": round(model_xi_points, 1),
        "deltaVsNoChange": round(model_xi_points - no_change_points, 1),
        "deltaVsBaselineXi": round(model_xi_points - baseline_xi_points, 1),
    }

    # How much the model's and the baseline's lineups actually overlap -- the
    # trust signal KD2 wanted on screen (F4), companion to the XI toggle.
    lineup_agreement = len(set(starting_ids) & set(bl_start_ids))

    # One-line "why" on every held player, so a tight call (benching a premium
    # keeper on 0.2) reads as a decision, not a bug (F6).
    xi_cut = min(
        (
            card_by_id[i]["projectedPoints"]
            for i in starting_ids
            if card_by_id[i].get("projectedPoints") is not None
        ),
        default=None,
    )

    def _opp_str(card: dict) -> str:
        legs = card.get("opponents") or []
        if not legs:
            return "blank gameweek"
        leg = legs[0]
        return f"{'v' if leg.get('wasHome') else '@'}{leg.get('team', '?')} (FDR {leg.get('fdrRating', '-')})"

    for c in players:
        pp = c.get("projectedPoints")
        pps = f"{pp:.1f}" if pp is not None else "—"
        if c["isCaptain"]:
            if captain_edge and vice is not None:
                c["rationale"] = (
                    f"{pps} proj — {captain_edge['label']}, "
                    f"+{captain_edge['points']:.1f} on {vice['webName']}"
                )
            else:
                c["rationale"] = f"{pps} proj — clear top score"
        elif c["isViceCaptain"]:
            c["rationale"] = f"{pps} proj — next best after {captain['webName']}"
        elif c["role"] == "start":
            c["rationale"] = f"{pps} proj — {_opp_str(c)}"
        else:
            cut = f", under the {xi_cut:.1f} XI cut" if xi_cut is not None else ""
            c["rationale"] = f"{pps} proj{cut} — {_opp_str(c)}"

    # Suggested XI for every gameweek in the rolling window, not just the next
    # one: same fifteen held players, best legal formation and captain for that
    # gameweek's fixtures. Player identity (name/team/price) is carried once on
    # ``squad.players``; these rows are keyed by id.
    et_by_id = {c["id"]: (c["elementType"] or 4) for c in players}
    new_to_fpl = {c["id"]: c for c in players if c.get("newToFpl")}
    upcoming = []
    for gw in range(target_gw, target_gw + ROLLING_WINDOW):
        gw_players = []
        for pid in squad_ids:
            if pid not in feature_frame.index:
                # a player new to FPL (held_player_card): in every week's lineup at 0 xP, so the
                # pitch, ticker and shortlist all show the 15 the manager holds
                if new_to_fpl.get(pid):
                    gw_players.append({"id": pid, "projectedPoints": 0.0, "provisional": True, "minutesRisk": False, "opponents": []})
                continue
            d = model.project_detail(feature_frame.loc[pid], gw, ctx)
            gw_players.append(
                {
                    "id": pid,
                    "projectedPoints": d.get("points"),
                    "provisional": d.get("provisional", False),
                    "minutesRisk": bool(minutes_risk_by_id.get(pid, False)),
                    "opponents": [
                        {
                            "team": o.get("team"),
                            "wasHome": o.get("wasHome"),
                            "fdrRating": o.get("fdrRating"),
                        }
                        for o in d.get("opponents", [])
                    ],
                }
            )
        pts_by_id = {p["id"]: p["projectedPoints"] for p in gw_players}
        gw_start, gw_benched = best_xi(
            [
                {
                    "id": p["id"],
                    "element_type": et_by_id.get(p["id"], 4),
                    "projected": p["projectedPoints"] if p["projectedPoints"] is not None else -1.0,
                }
                for p in gw_players
            ]
        )
        gw_start_ids = [p["id"] for p in gw_start]
        gw_bench_ids = [p["id"] for p in gw_benched]
        gw_cap_rank = sorted(
            (
                p
                for p in gw_players
                if p["id"] in gw_start_ids
                and not p["provisional"]
                and p["projectedPoints"] is not None
            ),
            key=lambda p: p["projectedPoints"],
            reverse=True,
        )
        gw_cap = gw_cap_rank[0]["id"] if gw_cap_rank else None
        gw_vice = gw_cap_rank[1]["id"] if len(gw_cap_rank) > 1 else None
        gw_total = sum((pts_by_id.get(i) or 0.0) for i in gw_start_ids) + (
            pts_by_id.get(gw_cap) or 0.0
        )
        upcoming.append(
            {
                "gameweek": gw,
                "points": round(gw_total, 1),
                "startingXi": gw_start_ids,
                "bench": gw_bench_ids,
                "captainId": gw_cap,
                "viceCaptainId": gw_vice,
                "players": gw_players,
            }
        )

    # Per-component expected-points breakdown for the held fifteen, target
    # gameweek only -- the live tracker decays attacking value on the clock and
    # re-derives clean-sheet from the scoreline (KTD3, KTD6).
    squad_components = {}
    for pid in squad_ids:
        if pid not in feature_frame.index:
            if new_to_fpl.get(pid):
                squad_components[str(pid)] = new_to_fpl[pid]["breakdown"]["components"]
            continue
        detail = model.project_detail(feature_frame.loc[pid], target_gw, ctx)
        squad_components[str(pid)] = detail.get("components", {})

    # Baked hold-rank margin for the live tracker's par score (KTD2).
    par_hold_margin, margin_provisional = par_margin(
        season_history.get("current") or [], bootstrap.get("events") or []
    )
    rank_calibration_fit = rank_calibration(
        season_history.get("current") or [], bootstrap.get("events") or []
    )

    scenarios = build_scenarios(
        pool,
        squad_ids,
        bank,
        season_history,
        target_gw,
        squad_cards=players,
        bootstrap_chips=bootstrap.get("chips"),
    )

    forecast = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "basedOnGameweek": based_on_gw,
        # Set when the squad isn't based_on_gw's own: the live week's (after
        # its deadline), or an earlier week's that FPL restores after a Free Hit.
        "squadFromGameweek": free_hit_reverted_from,
        "targetGameweek": target_gw,
        "rollingWindow": ROLLING_WINDOW,
        "overridesApplied": overrides_applied,
        # set while the squad is the live week's: saved transfers from before it no longer apply
        "overridesCutoff": overrides_cutoff,
        "deadlineTime": deadline_time_for_gw(bootstrap, target_gw),
        "squad": {
            "windowPoints": round(squad_window_total, 2),
            "players": players,
            "startingXi": starting_ids,
            "bench": bench_ids,
            "baselineXi": bl_start_ids,
            "baselineBench": bl_bench_ids,
            "baselineCaptainId": bl_captain_id,
            "yourXi": your_start_ids,
            "yourBench": your_bench_ids,
            "yourCaptainId": your_captain_id,
            "bank": bank,
            "bankNote": (
                "sell prices from your transfer history: FPL keeps half of any rise"
                if sell_by_id and all(pid in sell_by_id for pid in fpl_held)
                else "sell prices assume each player was bought at today's price"
            ),
        },
        "lineupAgreement": lineup_agreement,
        "effectiveGap": round(gap_bar, 1),
        "earlySeason": gap_bar > MEANINGFUL_UPGRADE_GAP + 1e-6,
        "nextGw": next_gw,
        "xiFloorCeiling": xi_floor_ceiling_band,
        "captain": (
            {
                "webName": captain["webName"],
                "id": captain["id"],
                "points": round(captain["projectedPoints"], 1),
            }
            if captain
            else None
        ),
        "viceCaptain": (
            {
                "webName": vice["webName"],
                "id": vice["id"],
                "points": round(vice["projectedPoints"], 1),
            }
            if vice
            else None
        ),
        "captainEdge": captain_edge,
        # The out-of-sample record is scored on the app owner's squad only, so a
        # guest build (include_model_record=False) gets null, never the owner's numbers.
        "runningRecord": load_running_record() if include_model_record else None,
        "parCalibration": load_par_calibration_record() if include_model_record else None,
        "lastGameweek": last_gameweek_review(
            bootstrap, elements_by_id, based_on_gw, picks, entry_history, include_model_record
        ),
        "upcoming": upcoming,
        "pool": pool,
        "squadComponents": squad_components,
        "parMargin": round(par_hold_margin, 1),
        "marginProvisional": margin_provisional,
        "parBuffer": PAR_BUFFER_POINTS,
        "parBufferProvisional": PAR_BUFFER_PROVISIONAL_POINTS,
        "rankCalibration": rank_calibration_fit,
        "scenarios": scenarios,
        # Per-team chip windows (None = unknown, see compute_chip_status).
        "chips": compute_chip_status(bootstrap.get("chips"), season_history.get("chips"), target_gw),
        "history": build_history(season_history, include_model_record, bootstrap.get("events"), load_top1k_record()),
        # the gameweeks the cards' recentPoints / recentMinutes / recentExpected cover, oldest first
        "recentGameweeks": recent_gws,
    }
    return forecast


def main(now: datetime | None = None) -> int:
    """The daily cron's own entrypoint: builds and writes the pre-cached
    forecast for this app's own team (``TEAM_ID``) from the committed daily
    snapshots. An on-demand lookup for any other team (api/forecast.py) calls
    ``build_pool_context``/``build_personal_forecast`` directly instead, with
    a live-fetched squad in place of the disk reads below -- same two
    functions, same model, just a different source for "whose squad is
    this"."""
    now = now or datetime.now(timezone.utc)

    bootstrap = load_bootstrap()
    if bootstrap is None:
        print("No bootstrap-static snapshot yet — run scripts/snapshot.py first", file=sys.stderr)
        return 1

    picks_result = load_latest_picks()
    if picks_result is None:
        print("No squad picks snapshot yet (no finished gameweek) — nothing to forecast", file=sys.stderr)
        return 0

    based_on_gw, picks, entry_history = picks_result
    target_gw = upcoming_gameweek(bootstrap, now, fallback=based_on_gw + 1)

    latest_raw = load_picks_snapshot(based_on_gw) or {}
    # Mid-gameweek, the week in play (the one before the target) has public
    # picks with this week's transfers and bank in them; build from those,
    # as the guest path does. The finished week is still the one reviewed.
    squad_gw, squad_chip = based_on_gw, latest_raw.get("active_chip")
    squad_from_picks, squad_from_entry = picks, entry_history
    live_gw = target_gw - 1
    live = load_live_picks(live_gw) if live_gw > based_on_gw else None
    if live and live.get("picks"):
        squad_gw, squad_chip = live_gw, live.get("active_chip")
        squad_from_picks, squad_from_entry = live["picks"], live.get("entry_history", {})
        print(f"live picks: building from the GW{live_gw} squad (deadline passed, not finished)")
    squad_picks, squad_entry_history, reverted_from = squad_after_free_hit(
        squad_gw, squad_chip, squad_from_picks, squad_from_entry, load_picks_snapshot
    )
    if reverted_from is not None:
        print(f"free hit: GW{squad_gw} was a Free Hit -- building from the GW{reverted_from} squad")
    # which gameweek's squad the forecast starts from, when not the reviewed one
    squad_from_gw = reverted_from if reverted_from is not None else (squad_gw if squad_gw != based_on_gw else None)

    # the live week's deadline once its locked squad is the one we build from
    overrides_cutoff = deadline_time_for_gw(bootstrap, squad_gw) if squad_gw > based_on_gw else None
    overrides = load_overrides(based_on_gw, overrides_cutoff)
    squad_ids = [p["element"] for p in squad_picks]
    overrides_applied = 0
    if overrides:
        original_ids = set(squad_ids)
        squad_ids = apply_overrides(squad_ids, overrides)
        # net players actually replaced: skipped overrides don't count, and a
        # chain (A->B then B->C) is one transfer, as FPL counts it
        overrides_applied = len(original_ids - set(squad_ids))
        print(f"overrides: applied {overrides_applied} manual transfer(s)")

    pool_ctx = build_pool_context(bootstrap, target_gw)
    cache_path = save_pool_context(pool_ctx, target_gw)
    print(f"cached pool context for GW{target_gw} -> {cache_path}")
    # Also the week after: once GW{target_gw}'s deadline passes, a guest's
    # target is GW{target_gw + 1} until the next nightly run.
    if target_gw < 38:
        try:  # a cache for guests: never let it stop the owner's own forecast
            next_path = save_pool_context(build_pool_context(bootstrap, target_gw + 1), target_gw + 1, keep_from=target_gw)
            print(f"cached pool context for GW{target_gw + 1} -> {next_path}")
        except Exception as exc:  # noqa: BLE001
            print(f"cached pool context for GW{target_gw + 1}: FAILED ({exc}) -- guests refit live", file=sys.stderr)
    season_history = load_entry_history()
    forecast = build_personal_forecast(
        bootstrap,
        pool_ctx,
        based_on_gw,
        picks,
        entry_history,
        squad_ids,
        overrides_applied=overrides_applied,
        overrides_cutoff=overrides_cutoff,
        season_history=season_history,
        squad_picks=squad_picks,
        squad_entry_history=squad_entry_history,
        free_hit_reverted_from=squad_from_gw,
        transfers=load_transfers(),
    )
    # the owner's armband record; a guest lookup only has one week's picks
    forecast["captainHistory"] = captain_history(pool_ctx["elementsById"])

    out_dir = DATA_DIR / "forecast"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"gw{target_gw}.json"
    out_path.write_text(json.dumps(forecast, indent=2, sort_keys=True))
    print(f"forecast for GW{target_gw} (based on GW{based_on_gw} squad): -> {out_path}")
    scenarios = forecast["scenarios"]
    top_scenario = (scenarios["byHorizon"].get("1") or [None])[0]
    print(
        f"free transfers: {scenarios['freeTransfers']['value']} "
        f"({scenarios['freeTransfers']['derivation']}); "
        f"top 1-GW scenario net points: {top_scenario['netPoints'] if top_scenario else None}; "
        f"captain: {forecast['captain']['webName'] if forecast['captain'] else None}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
