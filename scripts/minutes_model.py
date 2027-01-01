"""Phase 1, component 1: minutes. Highest leverage — most forecast error is
"he didn't play", per the plan doc.

v1 shrinks towards a within-season, cross-player prior (the position's
average minutes/per-90 rate so far) — always available, but weak early in
a season and identical for every player at a position.

Now that scripts/resolve_entities.py exists, a player resolved to a past
season gets a *personal* prior instead: their own minutes-per-start and
per-90 rate from data/entity-resolution's most recent run, pulled from
vaastav's players_raw.csv for that season. This only covers FPL-to-FPL
history (see resolve_entities.py's docstring on why Understat/FBref
aren't in scope) and only helps players who were in the league last
season — a new signing or promoted-team player still falls back to the
position prior, same as before.

Outputs, per player:
  p_start, p_cameo, p_unused  — chance of 60+ minutes, of fewer, of none
  expected_minutes            — minutes per match
                                (all four: the last ten gameweeks, newest counting
                                most, without matches missed injured or banned;
                                see engine/minutes.py and ruled_out_ids)
  per_90_points                — shrunk points-per-90-played rate

Downstream (compute_forecast.py) multiplies expected_minutes/90 x per_90_points
instead of using a flat last-5-GW total-points average — this is the actual
"replace one component" step from the plan's Phase 1.
"""

from __future__ import annotations

import csv
import json
import sys
import urllib.error
import urllib.request
from io import StringIO
from pathlib import Path
from typing import Callable

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine.config import MINUTES_WINDOW_GWS  # noqa: E402
from engine.live import match_minutes  # noqa: E402
from engine.minutes import average_profile, recent_profile  # noqa: E402

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
ROLLING_WINDOW = 5  # gameweeks behind the prior and per90Points

# Pseudo-observations for empirical Bayes shrinkage. Small on purpose — this
# is meant to be conservative, not to manufacture confidence from nothing.
START_SHRINKAGE_GAMES = 3
MINUTES_SHRINKAGE_GAMES = 3
PER90_SHRINKAGE_MINUTES = 180  # ~2 full games' worth
# Pseudo-appearances behind the prior's minutes per appearance (see minutes_per_appearance).
PRIOR_APPEARANCE_WEIGHT = 5

# Most recent completed season only — see resolve_entities.py for why this
# isn't derived automatically. A prior two seasons back is weaker signal
# than this season's own within-season data by the time it'd matter.
PRIOR_SEASON = "2025-26"
VAASTAV_BASE = "https://raw.githubusercontent.com/vaastav/Fantasy-Premier-League/master/data"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text())


def latest_bootstrap() -> tuple[str, dict] | None:
    d = DATA_DIR / "bootstrap-static"
    if not d.exists():
        return None
    files = sorted(d.glob("*.json"))
    if not files:
        return None
    return files[-1].stem, load_json(files[-1])


def load_event_live_history() -> dict[int, dict]:
    """The last MINUTES_WINDOW_GWS finished gameweeks' payloads by gameweek, oldest first."""
    d = DATA_DIR / "event-live"
    if not d.exists():
        return {}
    gw_of = lambda p: int(p.stem.removeprefix("gw"))  # noqa: E731
    files = sorted(d.glob("gw*.json"), key=gw_of)
    return {gw_of(f): load_json(f) for f in files[-MINUTES_WINDOW_GWS:]}


def ruled_out_ids(gw: int) -> set[int]:
    """Players FPL listed as injured or suspended, with no chance of playing, at that gameweek's
    deadline: read from the forecast frozen before it. Empty when there is no such forecast."""
    path = DATA_DIR / "forecast" / f"gw{gw}.json"
    if not path.exists():
        return set()
    out = set()
    for player in load_json(path).get("pool") or []:
        availability = player.get("availability") or {}
        if availability.get("status") in ("i", "s") and not availability.get("chance"):
            out.add(player["id"])
    return out


def available_matches(
    history: dict[int, dict], not_fit_now: set[int], ruled_out: Callable[[int], set[int]] = ruled_out_ids
) -> dict[int, list[int]]:
    """Minutes per match for each player, oldest first, leaving out matches he missed while
    injured or banned: they say nothing about his place once he is fit. Counting them as benchings
    under-predicted fully fit players who had been out by 16 minutes a match in GW12-18 of 2026-27
    (199 player-weeks; RMSE 31.5, against 27.8 without them).

    Someone still injured or doubtful (`not_fit_now`) keeps his zeros: a listed return often slips,
    and dropping them was worse for the weeks after it (RMSE 24.9 to 26.6, 764 player-weeks). So
    does a player ruled out of every match in the window, as there is nothing else to go on."""
    everything: dict[int, list[int]] = {}
    fit: dict[int, list[int]] = {}
    for gw, payload in history.items():
        out = ruled_out(gw)
        for el in payload.get("elements", []):
            minutes = match_minutes(el)
            everything.setdefault(el["id"], []).extend(minutes)
            fit.setdefault(el["id"], []).extend(m for m in minutes if m > 0 or el["id"] not in out or el["id"] in not_fit_now)
    return {pid: fit[pid] or minutes for pid, minutes in everything.items()}


def load_entity_resolution() -> dict[str, dict]:
    d = DATA_DIR / "entity-resolution"
    if not d.exists():
        return {}
    files = sorted(d.glob("*.json"))
    if not files:
        return {}
    return load_json(files[-1]).get("resolved", {})


def fetch_prior_season_stats() -> dict[int, dict]:
    """historical id (in PRIOR_SEASON) -> {minutes, points, starts} for that season."""
    url = f"{VAASTAV_BASE}/{PRIOR_SEASON}/players_raw.csv"
    req = urllib.request.Request(url, headers={"User-Agent": "gafferfpl-minutes-model/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            text = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        print(f"prior-season stats: fetch failed ({exc}) — falling back to position prior only")
        return {}

    stats: dict[int, dict] = {}
    for row in csv.DictReader(StringIO(text)):
        try:
            stats[int(row["id"])] = {
                "minutes": int(row["minutes"]),
                "points": int(row["total_points"]),
                "starts": int(row.get("starts", 0)),
            }
        except (KeyError, ValueError):
            continue
    return stats


def personal_prior(
    current_id: int, resolved: dict[str, dict], prior_season_stats: dict[int, dict]
) -> tuple[float | None, float | None]:
    """(prior_minutes_per_appearance, prior_per90_points) from PRIOR_SEASON, or
    (None, None) if this player wasn't resolved to it or never played."""
    entry = resolved.get(str(current_id))
    if not entry:
        return None, None
    hist_id = entry.get("bySeason", {}).get(PRIOR_SEASON)
    if hist_id is None:
        return None, None
    stats = prior_season_stats.get(hist_id)
    if not stats or stats["minutes"] == 0:
        return None, None

    appearances = stats["starts"] if stats["starts"] > 0 else 1
    prior_minutes = stats["minutes"] / appearances
    prior_per90 = stats["points"] / stats["minutes"] * 90
    return prior_minutes, prior_per90


SEASON_GAMES = 38
MAX_MATCH_MINUTES = 90.0


def personal_start_rate(
    current_id: int, resolved: dict[str, dict], prior_season_stats: dict[int, dict]
) -> float | None:
    """His share of last season's league games that he started, or None without a resolved row."""
    entry = resolved.get(str(current_id))
    hist_id = entry.get("bySeason", {}).get(PRIOR_SEASON) if entry else None
    stats = prior_season_stats.get(hist_id) if hist_id is not None else None
    if not stats:
        return None
    return max(0.0, min(1.0, stats["starts"] / SEASON_GAMES))


def personal_prior_minutes(minutes_per_start: float, appearances: int, games: int, anchor_rate: float) -> float:
    """The personal prior: last season's minutes per start (at most one match, 90), times how often
    he features now (his window appearance rate, shrunk towards `anchor_rate`; main passes the
    midpoint of last season's start rate and his position's appearance rate).

    Last season's minutes per start alone said nothing about whether he plays this season, and
    counted his bench minutes on top of his starts (154 of 406 priors were over 90, a few over
    250). Walk-forward over GWs 6-17 (scripts/minutes_backtest.py, data/record/minutes-backtest.json),
    personal-prior players, RMSE in minutes:
      before: 37.3, bias +21.0 (+31.8 for players with no minutes in five games)
      now:    26.9, bias +3.3 (+2.5 with no minutes in five games)
      plain mean of his last five games: 27.3, bias +0.2
    So the honest headline is "no longer badly biased, and ~1.5% better than a plain five-game
    mean", not a big win over the mean; for players with no minutes in five games the plain mean is
    still better (bias -1.3, RMSE 8.6 vs +2.5, 8.8).

    The anchor was chosen on those same 12 GWs, then checked on three seasons it had never seen
    (scripts/minutes_backtest_seasons.py, data/record/minutes-backtest-seasons.json): the midpoint
    has the lowest RMSE of the three anchors in 2023-24, 2024-25 and 2025-26, by 0.04-0.10 minutes.

    `minutes_per_start` is last season's figure blended with this window's own appearances: see
    minutes_per_appearance."""
    return min(MAX_MATCH_MINUTES, minutes_per_start) * shrunk_appearance_rate(appearances, games, anchor_rate)


def minutes_per_appearance(prior: float, minutes: list[int]) -> float:
    """Minutes he gets when he features: the prior (last season's minutes per start, or his
    position's minutes per appearance; at most 90) as PRIOR_APPEARANCE_WEIGHT pseudo-appearances,
    averaged with the window's real ones.

    Without this an impact sub's cameos counted as appearances worth a starter's minutes, so
    resolved players with 3+ window appearances all under 45 minutes were over-predicted by +7.1.
    Capping the prior at his own window average instead (the obvious fix) overshoots to about -10
    to -12 and has a worse RMSE in all four seasons, because some of those subs do become starters.

    The weight was chosen on 2023-24 and 2024-25 only, then confirmed on 2025-26 and on this
    season's GWs 6-17 (scripts/minutes_backtest_seasons.py)."""
    played = [m for m in minutes if m > 0]
    return (sum(played) + PRIOR_APPEARANCE_WEIGHT * min(MAX_MATCH_MINUTES, prior)) / (
        len(played) + PRIOR_APPEARANCE_WEIGHT
    )


def shrunk_appearance_rate(appearances: int, games: int, position_rate: float) -> float:
    """The player's share of games with minutes, pulled towards his position's share with
    MINUTES_SHRINKAGE_GAMES pseudo-games, so five blanks (an injury, a new signing yet to
    debut) don't read as "will never play"."""
    return (appearances + MINUTES_SHRINKAGE_GAMES * position_rate) / (games + MINUTES_SHRINKAGE_GAMES)


def position_prior_minutes(appearance_minutes: list[int], appearance_rate: float) -> float:
    """The position prior for a player with no prior-season row: the position's
    minutes per APPEARANCE (games with minutes > 0), times this player's own
    appearance rate in the window.

    Averaging over every row instead (the old prior) counts the squad fillers who
    never play: 54% of DEF rows are 0 minutes, so the DEF prior was 33.8 and every
    nailed newcomer was pulled down by ~20 minutes (Jacquet and Muharemović, five
    straight 90s, showed 68.9). Averaging over appearances alone would push the
    other way and lift fillers who never play; scaling by the player's own
    (shrunk) appearance rate keeps them low."""
    if not appearance_minutes:
        return 0.0
    return sum(appearance_minutes) / len(appearance_minutes) * max(0.0, min(1.0, appearance_rate))


def main() -> int:
    bootstrap_result = latest_bootstrap()
    if bootstrap_result is None:
        print("No bootstrap-static snapshot yet — run scripts/snapshot.py first")
        return 1
    bootstrap_date, bootstrap = bootstrap_result

    window = load_event_live_history()
    history = [window[gw] for gw in sorted(window)[-ROLLING_WINDOW:]]
    if not history:
        print("No finished-gameweek data yet (data/event-live is empty) — nothing to fit")
        return 0

    element_type_by_id = {el["id"]: el["element_type"] for el in bootstrap["elements"]}

    resolved = load_entity_resolution()
    prior_season_stats = fetch_prior_season_stats() if resolved else {}
    personal_prior_hits = 0

    # Per player, across the recent finished GWs: minutes per match, and total points.
    per_player: dict[int, list[int]] = {}
    points_by_player: dict[int, int] = {}
    for gw_data in history:
        for el in gw_data.get("elements", []):
            per_player.setdefault(el["id"], []).extend(match_minutes(el))
            points_by_player[el["id"]] = points_by_player.get(el["id"], 0) + (
                el.get("stats", {}).get("total_points", 0)
            )

    # Position-level priors: average start rate and per-90 rate across all
    # players observed so far, grouped by element_type. This is the
    # within-season substitute for a real prior-season prior.
    position_minutes: dict[int, list[int]] = {}
    position_points: dict[int, int] = {}
    for pid, minutes_list in per_player.items():
        etype = element_type_by_id.get(pid)
        if etype is None:
            continue
        position_minutes.setdefault(etype, []).extend(minutes_list)
        position_points[etype] = position_points.get(etype, 0) + points_by_player[pid]

    def position_prior_per90(etype: int) -> float:
        total_minutes = sum(position_minutes.get(etype, []))
        if total_minutes == 0:
            return 0.0
        return position_points.get(etype, 0) / total_minutes * 90

    not_fit_now = {el["id"] for el in bootstrap["elements"] if el.get("status") in ("i", "d")}
    matches_by_id = available_matches(window, not_fit_now)
    matches_by_position: dict[int, list[int]] = {}
    for pid, matches in matches_by_id.items():
        matches_by_position.setdefault(element_type_by_id.get(pid), []).extend(matches)
    position_profiles = {etype: average_profile(rows) for etype, rows in matches_by_position.items()}

    predictions: dict[str, dict] = {}
    for pid, minutes_list in per_player.items():
        etype = element_type_by_id.get(pid)
        if etype is None:
            continue
        # every gameweek in the window a blank: say "no minutes", because a player missing from
        # this file gets the model's 45-minute fringe default
        minutes_list = minutes_list or [0]
        n = len(minutes_list)
        personal_minutes, personal_per90 = personal_prior(pid, resolved, prior_season_stats)
        prior_source = "position"
        appearances = sum(1 for m in minutes_list if m > 0)
        rows = position_minutes.get(etype, [])
        apps = [m for m in rows if m > 0]
        position_rate = len(apps) / len(rows) if rows else 0.0
        if personal_minutes is not None:
            last_rate = personal_start_rate(pid, resolved, prior_season_stats) or 0.0
            prior_minutes = personal_prior_minutes(
                minutes_per_appearance(personal_minutes, minutes_list), appearances, n, (last_rate + position_rate) / 2
            )
            prior_per90 = personal_per90
            prior_source = f"{PRIOR_SEASON}-personal"
            personal_prior_hits += 1
        else:
            rate = shrunk_appearance_rate(appearances, n, position_rate)
            own = minutes_per_appearance(sum(apps) / len(apps), minutes_list) if apps else 0.0
            prior_minutes = own * rate
            prior_per90 = position_prior_per90(etype)

        matches = matches_by_id[pid] or [0]
        profile = recent_profile(matches, {**position_profiles[etype], "expectedMinutes": prior_minutes})

        total_minutes = sum(minutes_list)
        total_points = points_by_player[pid]
        shrunk_per90 = (
            total_points * 90 + PER90_SHRINKAGE_MINUTES * prior_per90
        ) / (total_minutes + PER90_SHRINKAGE_MINUTES)

        predictions[str(pid)] = {
            "gamesObserved": len(matches),
            "pStart": round(profile["pStart"], 3),
            "pCameo": round(profile["pCameo"], 3),
            "pUnused": round(1 - profile["pStart"] - profile["pCameo"], 3),
            "expectedMinutes": round(profile["expectedMinutes"], 1),
            "per90Points": round(shrunk_per90, 2),
            "priorSource": prior_source,
        }

    out = {
        "bootstrapDate": bootstrap_date,
        "gameweeksUsed": len(window),
        "rollingWindow": MINUTES_WINDOW_GWS,
        "priorSeason": PRIOR_SEASON,
        "personalPriorHits": personal_prior_hits,
        "predictions": predictions,
    }

    out_dir = DATA_DIR / "minutes-model"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{bootstrap_date}.json"
    out_path.write_text(json.dumps(out, indent=2, sort_keys=True))
    print(
        f"minutes model: {len(predictions)} players, {len(window)} GWs, "
        f"{personal_prior_hits} using {PRIOR_SEASON} personal prior -> {out_path}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
