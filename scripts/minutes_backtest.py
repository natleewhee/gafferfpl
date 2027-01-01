"""Walk-forward backtest of the minutes model's priors: OLD (before commit 0c05f35), NEW (0c05f35's
position prior), NOW (NEW plus the personal prior scaled by how often the player features now, #243),
CAP (NOW with an impact sub's prior capped at his own window average; tried and rejected), BLEND (NOW with minutes per appearance blended with the window's own, #244)
and RECENT (BLEND's prior, but the last ten gameweeks with the newest counting most, and without matches missed injured or banned; what minutes_model runs).

Question: did the "minutes prior" fix (position prior = minutes per APPEARANCE x
the player's shrunk appearance rate) predict next-gameweek minutes better than
the prior it replaced (mean of ALL position rows, zeros included)?

Method (leakage-free):
  for each target GW g with ROLLING_WINDOW finished GWs g-5..g-1 on disk,
    fit OLD and NEW using ONLY those window GWs (position rows, player rows),
    predict expectedMinutes for g exactly as scripts/minutes_model.py does,
    then (and only then) read GW g's actual minutes.

OLD and NEW share the personal-prior path (players resolved to PRIOR_SEASON use
their own minutes per start, unchanged by 0c05f35), so OLD vs NEW differ only for
position-prior players. NOW changes only personal-prior players: last season's
minutes per start times the window appearance rate shrunk towards last season's
start rate and his position's appearance rate (minutes_model.personal_prior_minutes). The report gives both the whole population and the
position-prior-only population; the latter is the one that measures the change.

Population, per target GW g: players with at least one row in the window, a row
in GW g, an element_type in the latest bootstrap, and exactly one fixture for
their (current bootstrap) team in GW g. Players who first appear in GW g are not
predictable by either method and are excluded; blank/double GW players likewise.

Usage: python3 scripts/minutes_backtest.py [--no-personal] [--seed N]
Writes data/record/minutes-backtest.json.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Mapping

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine.config import MINUTES_WINDOW_GWS  # noqa: E402
from engine.live import match_minutes  # noqa: E402
from engine.minutes import average_profile, recent_profile  # noqa: E402
from scripts.minutes_model import (  # noqa: E402
    DATA_DIR,
    MAX_MATCH_MINUTES,
    MINUTES_SHRINKAGE_GAMES,
    ROLLING_WINDOW,
    available_matches,
    fetch_prior_season_stats,
    latest_bootstrap,
    load_entity_resolution,
    load_json,
    minutes_per_appearance,
    personal_prior,
    personal_prior_minutes,
    personal_start_rate,
    position_prior_minutes,
    ruled_out_ids,
    shrunk_appearance_rate,
)

POSITION_NAMES = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}
OUT_PATH = DATA_DIR / "record" / "minutes-backtest.json"
BOOTSTRAP_RESAMPLES = 10000


# --- the two priors -----------------------------------------------------------


def old_position_prior(rows: list[int], player_minutes: list[int]) -> float:
    """Before 0c05f35: the mean of every minutes row at the position, 0s included."""
    vals = rows or [0]
    return sum(vals) / len(vals)


def new_position_prior(rows: list[int], player_minutes: list[int]) -> float:
    """After 0c05f35 (same expression as minutes_model.main)."""
    apps = [m for m in rows if m > 0]
    position_rate = len(apps) / len(rows) if rows else 0.0
    rate = shrunk_appearance_rate(sum(1 for m in player_minutes if m > 0), len(player_minutes), position_rate)
    return position_prior_minutes(apps, rate)


def capped_minutes(prior: float, minutes: list[int]) -> float:
    """The rejected impact-sub fix: under 60 minutes per window appearance, never above that average."""
    played = [m for m in minutes if m > 0]
    own = sum(played) / len(played) if played else MAX_MATCH_MINUTES
    return min(prior, own) if own < 60 else prior


# methods that adjust the prior's minutes per appearance using the player's own window
PER_APPEARANCE: dict[str, Callable[[float, list[int]], float]] = {
    "CAP": capped_minutes,
    "BLEND": minutes_per_appearance,  # the prior minutes_model.main uses
}


def own_position_prior(per_appearance: Callable[[float, list[int]], float]) -> Callable[[list[int], list[int]], float]:
    """NEW, with the position's minutes per appearance adjusted by the player's own."""
    def prior(rows: list[int], player_minutes: list[int]) -> float:
        apps = [m for m in rows if m > 0]
        if not apps:
            return 0.0
        rate = shrunk_appearance_rate(sum(1 for m in player_minutes if m > 0), len(player_minutes), len(apps) / len(rows))
        return per_appearance(sum(apps) / len(apps), player_minutes) * rate
    return prior


METHODS: dict[str, Callable[[list[int], list[int]], float]] = {
    "OLD": old_position_prior,
    "NEW": new_position_prior,
    "NOW": new_position_prior,
    "CAP": own_position_prior(capped_minutes),
    "BLEND": own_position_prior(minutes_per_appearance),
}
# methods whose personal prior is scaled by the player's current appearance rate
SCALED_PERSONAL = {"NOW", "CAP", "BLEND"}
ALL_METHODS = [*METHODS, "RECENT"]

# a personal prior: last season's minutes per start, with his start rate when known (a bare float
# is minutes per start alone, start rate unknown, treated as 0)


# --- fit ----------------------------------------------------------------------


def fit(
    window: list[dict],
    element_type_by_id: Mapping[int, int],
    personal_minutes_by_id: Mapping[int, "float | tuple[float, float]"],
    anchor: str = "midpoint",
    matches_by_id: Mapping[int, list[int]] | None = None,
) -> dict[int, dict]:
    """expectedMinutes per player under each method, from the window GW payloads only.
    `matches_by_id` is RECENT's longer window (minutes_model.available_matches), by default the
    same gameweeks. `anchor`
    ("midpoint", as shipped, "start" or "position") is what NOW, CAP and BLEND shrink the personal
    appearance rate towards.

    Mirrors minutes_model.main: per-player rows from the window, position rows
    pooled across all typed players, shrink with MINUTES_SHRINKAGE_GAMES pseudo-games
    toward the personal prior if there is one, else the method's position prior."""
    per_player: dict[int, list[int]] = {}
    for gw in window:
        for el in gw.get("elements", []):
            per_player.setdefault(el["id"], []).extend(match_minutes(el))

    position_rows: dict[int, list[int]] = {}
    for pid, mins in per_player.items():
        etype = element_type_by_id.get(pid)
        if etype is not None:
            position_rows.setdefault(etype, []).extend(mins)

    recent = matches_by_id if matches_by_id is not None else per_player
    recent_rows: dict[int, list[int]] = {}
    for pid, matches in recent.items():
        recent_rows.setdefault(element_type_by_id.get(pid), []).extend(matches)
    profiles = {etype: average_profile(rows) for etype, rows in recent_rows.items()}

    out: dict[int, dict] = {}
    for pid, mins in per_player.items():
        etype = element_type_by_id.get(pid)
        if etype is None:
            continue
        mins = mins or [0]  # as in minutes_model.main: all blanks
        n = len(mins)
        personal = personal_minutes_by_id.get(pid)
        mps, last_rate = (personal if isinstance(personal, tuple) else (personal, 0.0)) if personal is not None else (None, 0.0)
        apps = sum(1 for m in mins if m > 0)
        row = {"etype": etype, "window": mins, "personal": personal is not None}
        for name, prior_fn in METHODS.items():
            if mps is None:
                prior = prior_fn(position_rows.get(etype, []), mins)
            elif name in SCALED_PERSONAL:
                rows_ = position_rows.get(etype, [])
                pos_rate = sum(1 for m in rows_ if m > 0) / len(rows_) if rows_ else 0.0
                rate = {"midpoint": (last_rate + pos_rate) / 2, "start": last_rate, "position": pos_rate}[anchor]
                per_app = PER_APPEARANCE[name](min(MAX_MATCH_MINUTES, mps), mins) if name in PER_APPEARANCE else mps
                prior = personal_prior_minutes(per_app, apps, n, rate)
            else:
                prior = mps
            row[name] = (sum(mins) + MINUTES_SHRINKAGE_GAMES * prior) / (n + MINUTES_SHRINKAGE_GAMES)
            if name == "BLEND":
                profile = recent_profile(recent[pid] or [0], {**profiles[etype], "expectedMinutes": prior})
                row["RECENT"] = profile["expectedMinutes"]
        out[pid] = row
    return out


# --- walk forward ---------------------------------------------------------------


class GameweekStore:
    """GW number -> event-live payload, recording every read so a test can prove the
    fit for target g never touched g or later."""

    def __init__(self, gws: Mapping[int, dict]):
        self._gws = dict(gws)
        self.reads: list[int] = []

    def numbers(self) -> list[int]:
        return sorted(self._gws)

    def get(self, g: int) -> dict:
        self.reads.append(g)
        return self._gws[g]


def team_fixture_counts(fixtures: list[dict]) -> dict[int, Counter]:
    """GW -> Counter(team id -> fixtures that GW)."""
    counts: dict[int, Counter] = {}
    for f in fixtures:
        ev = f.get("event")
        if ev is None:
            continue
        c = counts.setdefault(ev, Counter())
        c[f["team_h"]] += 1
        c[f["team_a"]] += 1
    return counts


def walk_forward(
    store: GameweekStore,
    element_type_by_id: Mapping[int, int],
    personal_minutes_by_id: Mapping[int, "float | tuple[float, float]"],
    team_by_id: Mapping[int, int] | None = None,
    fixture_counts: Mapping[int, Counter] | None = None,
    window_size: int = ROLLING_WINDOW,
    anchor: str = "midpoint",
    ruled_out: Callable[[int], set[int]] = lambda gw: set(),
) -> tuple[list[dict], dict, dict[int, list[int]]]:
    """(per-prediction records, exclusion counts, GWs read while fitting each target).
    `ruled_out(gw)`: players listed injured or banned at that gameweek's deadline, when known."""
    available = set(store.numbers())
    records: list[dict] = []
    excluded = Counter()
    fit_reads: dict[int, list[int]] = {}
    for g in store.numbers():
        window_gws = list(range(g - window_size, g))
        if not all(w in available for w in window_gws):
            continue
        before = len(store.reads)
        history = {w: store.get(w) for w in range(g - MINUTES_WINDOW_GWS, g) if w in available}
        preds = fit([history[w] for w in window_gws], element_type_by_id, personal_minutes_by_id, anchor,
                    available_matches(history, ruled_out(g), ruled_out))
        fit_reads[g] = store.reads[before:]
        # per match, as expectedMinutes is; a single-fixture GW is just his minutes
        target = {el["id"]: match_minutes(el) for el in store.get(g).get("elements", [])}
        actual = {pid: sum(m) / len(m) for pid, m in target.items() if m}

        for pid in actual.keys() - preds.keys():
            excluded["noWindowRowsOrUntyped"] += 1
        for pid in preds.keys() - actual.keys():
            excluded["missingFromTargetGW"] += 1
        for pid in sorted(preds.keys() & actual.keys()):
            p = preds[pid]
            if team_by_id is not None and fixture_counts is not None:
                nfix = fixture_counts.get(g, Counter()).get(team_by_id.get(pid), 0)
                if nfix != 1:
                    excluded[f"teamHad{nfix}FixturesInGW"] += 1
                    continue
            apps = sum(1 for m in p["window"] if m > 0)
            records.append({
                "gw": g, "id": pid, "etype": p["etype"], "personal": p["personal"],
                "windowGames": len(p["window"]), "windowApps": apps,
                "windowMax": max(p["window"]),
                "actual": actual[pid], **{m: p[m] for m in ALL_METHODS},
                # naive references, not part of either method
                "windowMean": sum(p["window"]) / len(p["window"]), "lastGW": p["window"][-1],
            })
    return records, dict(excluded), fit_reads


# --- metrics --------------------------------------------------------------------


def metrics(rows: list[dict]) -> dict:
    if not rows:
        return {"n": 0}
    out: dict = {"n": len(rows), "meanActual": round(sum(r["actual"] for r in rows) / len(rows), 2)}
    for m in [m for m in ALL_METHODS if m in rows[0]]:
        err = [r[m] - r["actual"] for r in rows]
        out[m] = {
            "MAE": round(sum(abs(e) for e in err) / len(err), 3),
            "RMSE": round(math.sqrt(sum(e * e for e in err) / len(err)), 3),
            "bias": round(sum(err) / len(err), 3),
            "meanPred": round(sum(r[m] for r in rows) / len(rows), 2),
        }
    out["NEWminusOLD_MAE"] = round(out["NEW"]["MAE"] - out["OLD"]["MAE"], 3)
    out["NOWminusNEW_MAE"] = round(out["NOW"]["MAE"] - out["NEW"]["MAE"], 3)
    out["NOWminusNEW_RMSE"] = round(out["NOW"]["RMSE"] - out["NEW"]["RMSE"], 3)
    out["BLENDminusNOW_RMSE"] = round(out["BLEND"]["RMSE"] - out["NOW"]["RMSE"], 3)
    out["reference"] = {}
    for ref in ("windowMean", "lastGW"):
        if ref in rows[0]:
            err = [r[ref] - r["actual"] for r in rows]
            out["reference"][ref] = {
                "MAE": round(sum(abs(e) for e in err) / len(err), 3),
                "RMSE": round(math.sqrt(sum(e * e for e in err) / len(err)), 3),
                "bias": round(sum(err) / len(err), 3),
            }
    out["changedPredictions"] = sum(1 for r in rows if abs(r["NEW"] - r["OLD"]) > 1e-9)
    return out


def paired_by_gw(rows: list[dict], seed: int) -> dict:
    gws = sorted({r["gw"] for r in rows})
    per_gw = []
    for g in gws:
        sub = [r for r in rows if r["gw"] == g]
        mae = {m: sum(abs(r[m] - r["actual"]) for r in sub) / len(sub) for m in METHODS}
        per_gw.append({"gw": g, "n": len(sub), "OLD": round(mae["OLD"], 3), "NEW": round(mae["NEW"], 3),
                       "NOW": round(mae["NOW"], 3), "diff": mae["NEW"] - mae["OLD"],
                       "nowDiff": round(mae["NOW"] - mae["NEW"], 3)})
    diffs = [d["diff"] for d in per_gw]
    if not diffs:
        return {"perGW": []}
    rng = random.Random(seed)
    boots = sorted(
        sum(rng.choice(diffs) for _ in diffs) / len(diffs) for _ in range(BOOTSTRAP_RESAMPLES)
    )
    lo, hi = boots[int(0.025 * len(boots))], boots[int(0.975 * len(boots)) - 1]
    for d in per_gw:
        d["diff"] = round(d["diff"], 3)
    return {
        "perGW": per_gw,
        "gameweeks": len(diffs),
        "fractionGWsNewBeatsOld": round(sum(1 for d in diffs if d < 0) / len(diffs), 3),
        "gwsNewBeatsOld": sum(1 for d in diffs if d < 0),
        "gwsTied": sum(1 for d in diffs if d == 0),
        "gwsNowBeatsNew": sum(1 for d in per_gw if d["nowDiff"] < 0),
        "meanDiffMAE_NEWminusOLD": round(sum(diffs) / len(diffs), 3),
        "bootstrap95CI": [round(lo, 3), round(hi, 3)],
        "bootstrapResamples": BOOTSTRAP_RESAMPLES,
        "note": "negative = NEW has lower MAE. Bootstrap over GWs treats them as independent; "
                "overlapping 5-GW windows make them positively correlated, so this CI is optimistic.",
    }


def is_impact_sub(r: dict) -> bool:
    """3+ window appearances, none reaching 45 minutes."""
    return r["windowApps"] >= 3 and r["windowMax"] < 45


def breakdown(rows: list[dict], seed: int) -> dict:
    by_pos = {POSITION_NAMES.get(t, str(t)): metrics([r for r in rows if r["etype"] == t])
              for t in sorted({r["etype"] for r in rows})}
    return {
        "all": metrics(rows),
        "zeroMinutesAllWindow": metrics([r for r in rows if r["windowApps"] == 0 and r["windowGames"] == ROLLING_WINDOW]),
        "oneToThreeApps": metrics([r for r in rows if 1 <= r["windowApps"] <= 3]),
        "fourPlusApps": metrics([r for r in rows if r["windowApps"] >= 4]),
        "fivePlusAppsNailed": metrics([r for r in rows if r["windowApps"] == 5]),
        "impactSubs": metrics([r for r in rows if is_impact_sub(r)]),
        "byPosition": by_pos,
        "paired": paired_by_gw(rows, seed),
    }


# --- main -----------------------------------------------------------------------


def load_finished_gameweeks(fixtures: list[dict]) -> dict[int, dict]:
    finished_by_gw: dict[int, list[bool]] = {}
    for f in fixtures:
        if f.get("event") is not None:
            finished_by_gw.setdefault(f["event"], []).append(bool(f.get("finished")))
    out = {}
    for path in (DATA_DIR / "event-live").glob("gw*.json"):
        g = int(path.stem.removeprefix("gw"))
        flags = finished_by_gw.get(g)
        if flags and all(flags):
            out[g] = load_json(path)
    return out


def personal_minutes(element_ids: list[int]) -> tuple[dict[int, tuple[float, float]], str]:
    resolved = load_entity_resolution()
    if not resolved:
        return {}, "no entity-resolution file; personal-prior path not exercised"
    try:
        stats = fetch_prior_season_stats()
    except Exception as exc:  # network blocked (URLError, timeout, ...)
        return {}, f"prior-season fetch failed ({exc}); personal-prior path not exercised"
    if not stats:
        return {}, "prior-season fetch returned nothing; personal-prior path not exercised"
    out = {}
    for pid in element_ids:
        m, _ = personal_prior(pid, resolved, stats)
        if m is not None:
            out[pid] = (m, personal_start_rate(pid, resolved, stats) or 0.0)
    return out, f"personal prior from latest entity-resolution for {len(out)} players"


def fmt_table(title: str, groups: list[tuple[str, dict]]) -> str:
    head = f"{'group':<16}{'n':>6}  " + "".join(f"{m + ' MAE':>9}" for m in ALL_METHODS) + "  " + "".join(
        f"{m + ' RMSE':>10}" for m in ALL_METHODS) + "  " + "".join(f"{m + ' bias':>10}" for m in ALL_METHODS) + f"{'mean5 MAE/RMSE':>17}"
    lines = [title, head]
    for name, m in groups:
        if not m.get("n"):
            lines.append(f"{name:<16}{0:>6}")
            continue
        wm = m.get("reference", {}).get("windowMean")
        ref = f"{wm['MAE']:>9.2f}/{wm['RMSE']:<7.2f}" if wm else ""
        lines.append(f"{name:<16}{m['n']:>6}  " + "".join(f"{m[k]['MAE']:>9.2f}" for k in ALL_METHODS) + "  "
                     + "".join(f"{m[k]['RMSE']:>10.2f}" for k in ALL_METHODS) + "  "
                     + "".join(f"{m[k]['bias']:>+10.2f}" for k in ALL_METHODS) + ref)
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-personal", action="store_true", help="skip the vaastav fetch; every player on the position prior")
    ap.add_argument("--seed", type=int, default=20261230)
    args = ap.parse_args(argv)

    bs = latest_bootstrap()
    if bs is None:
        print("no bootstrap-static snapshot")
        return 1
    bootstrap_date, bootstrap = bs
    etype = {el["id"]: el["element_type"] for el in bootstrap["elements"]}
    team = {el["id"]: el["team"] for el in bootstrap["elements"]}
    fixtures_files = sorted((DATA_DIR / "fixtures").glob("*.json"))
    fixtures = load_json(fixtures_files[-1])["fixtures"] if fixtures_files else []

    if args.no_personal:
        personal, personal_note = {}, "--no-personal: personal-prior path not exercised"
    else:
        personal, personal_note = personal_minutes(list(etype))

    store = GameweekStore(load_finished_gameweeks(fixtures))
    fc = team_fixture_counts(fixtures) if fixtures else None
    records, excluded, fit_reads = walk_forward(store, etype, personal, team if fc else None, fc, ruled_out=ruled_out_ids)
    leak = {g: r for g, r in fit_reads.items() if any(x >= g for x in r)}
    assert not leak, f"leakage: {leak}"

    pos_only = [r for r in records if not r["personal"]]
    result = {
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "bootstrapDate": bootstrap_date,
        "fixturesFile": fixtures_files[-1].name if fixtures_files else None,
        "rollingWindow": ROLLING_WINDOW,
        "shrinkageGames": MINUTES_SHRINKAGE_GAMES,
        "targetGWs": sorted(fit_reads),
        "personalPrior": personal_note,
        "population": (
            "per target GW g: players with >=1 row in GWs g-5..g-1, a row in GW g, an element_type in the "
            "latest bootstrap, and exactly one fixture for their bootstrap team in GW g"
        ),
        "excluded": excluded,
        "caveats": [
            "positions and teams come from the latest bootstrap, not as of each GW",
            "personal prior uses the latest entity-resolution run (last season's data, so no in-season leakage)",
            "OLD and NEW differ only for position-prior players; 'positionPriorOnly' measures that change",
            "NOW and BLEND differ for every player with a window appearance",
            "NEW and NOW differ only for personal-prior players; 'personalPriorOnly' measures that change",
            "per-GW bootstrap ignores correlation between overlapping windows",
            "this scores expectedMinutes only; downstream points effects are not measured",
            "reference.windowMean / reference.lastGW are naive unshrunk baselines for context, not candidates",
            "expectedMinutes is a mean of a bimodal (0 or ~90) outcome: MAE favours median-like predictions, "
            "RMSE is the fairer score for a mean",
        ],
        "allPlayers": breakdown(records, args.seed),
        "positionPriorOnly": breakdown(pos_only, args.seed),
        "personalPriorOnly": breakdown([r for r in records if r["personal"]], args.seed),
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(result, indent=2, sort_keys=True))

    for key, label in (("positionPriorOnly", "POSITION-PRIOR PLAYERS (where OLD and NEW differ)"),
                       ("personalPriorOnly", "PERSONAL-PRIOR PLAYERS (where NEW and NOW differ)"),
                       ("allPlayers", "ALL PLAYERS")):
        b = result[key]
        groups = [("all", b["all"]), ("0 mins all 5", b["zeroMinutesAllWindow"]),
                  ("1-3 apps", b["oneToThreeApps"]), (">=4 apps", b["fourPlusApps"]),
                  ("5 apps", b["fivePlusAppsNailed"]), ("impact subs", b["impactSubs"])]
        groups += [(f"pos {k}", v) for k, v in b["byPosition"].items()]
        print(fmt_table(label, groups))
        p = b["paired"]
        print(f"  paired over {p['gameweeks']} GWs: NEW beats OLD in {p['gwsNewBeatsOld']}/{p['gameweeks']}; "
              f"mean ΔMAE {p['meanDiffMAE_NEWminusOLD']:+.3f}, 95% CI {p['bootstrap95CI']}")
        print(f"  NOW beats NEW in {p['gwsNowBeatsNew']}/{p['gameweeks']} GWs")
        print("  per-GW MAE (OLD/NEW/NOW): " + ", ".join(f"{d['gw']}:{d['OLD']:.2f}/{d['NEW']:.2f}/{d['NOW']:.2f}" for d in p["perGW"]))
        print()
    print(f"personal prior: {personal_note}")
    print(f"excluded: {excluded}")
    print(f"-> {OUT_PATH.relative_to(DATA_DIR.parent)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
