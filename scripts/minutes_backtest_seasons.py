"""The minutes backtest on three finished seasons (vaastav's archive), with each player's personal
prior taken from the season before, exactly as minutes_model.py does it live.

Why: #243's anchor was chosen on this season's GWs 6-17, and one season gives few impact subs and
no double gameweeks. These seasons were not used to choose anything in #243, and contain doubles.

Questions, one section each per season:
  anchors  does the midpoint anchor still beat last season's start rate or the position's rate?
  methods  BLEND (minutes per appearance blended with the window's own) against NOW (#243)
           and CAP (the impact-sub fix #243 suggested), and RECENT (the newest matches counting
           most, what minutes_model.py runs; the archive has no injury news to leave matches out)
  doubles  players with a double gameweek in the window: matches split, against summed

PRIOR_APPEARANCE_WEIGHT was chosen on TUNING_SEASONS; 2025-26 and the current season
(minutes_backtest.py) confirm it. Same leakage rule: a target GW is read only after its fit.

Usage: python3 scripts/minutes_backtest_seasons.py
Writes data/record/minutes-backtest-seasons.json.
"""

from __future__ import annotations

import csv
import json
import math
import random
import sys
import urllib.request
from io import StringIO
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scripts import minutes_backtest as mb  # noqa: E402
from scripts.minutes_model import (  # noqa: E402
    DATA_DIR,
    PRIOR_APPEARANCE_WEIGHT,
    SEASON_GAMES,
    VAASTAV_BASE,
)

SEASONS = [("2023-24", "2022-23"), ("2024-25", "2023-24"), ("2025-26", "2024-25")]  # (season, the one before)
TUNING_SEASONS = ["2023-24", "2024-25"]
OUT_PATH = DATA_DIR / "record" / "minutes-backtest-seasons.json"


def fetch_csv(path: str) -> list[dict]:
    req = urllib.request.Request(f"{VAASTAV_BASE}/{path}", headers={"User-Agent": "gafferfpl-minutes-model/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return list(csv.DictReader(StringIO(resp.read().decode("utf-8"))))


def payloads(rows: list[dict], players: set[int]) -> dict[int, dict]:
    """Archive rows (one per player per match) -> GW number -> event-live shaped payload."""
    by_gw: dict[int, dict[int, list[int]]] = {}
    for r in rows:
        pid = int(r["element"])
        if pid in players:
            by_gw.setdefault(int(r["GW"]), {}).setdefault(pid, []).append(int(r["minutes"]))
    return {
        gw: {"elements": [
            {"id": pid, "stats": {"minutes": sum(mins)},
             "explain": [{"stats": [{"identifier": "minutes", "value": m}]} for m in mins]}
            for pid, mins in els.items()
        ]}
        for gw, els in by_gw.items()
    }


def personal_from(current: list[dict], previous: list[dict]) -> dict[int, tuple[float, float]]:
    """id -> (last season's minutes per start, start rate); `code` is the same across seasons."""
    prev = {p["code"]: p for p in previous}
    out = {}
    for p in current:
        last = prev.get(p["code"])
        if last and int(last["minutes"]) > 0:
            starts = int(last["starts"])
            out[int(p["id"])] = (int(last["minutes"]) / max(1, starts), min(1.0, starts / SEASON_GAMES))
    return out


def summed(gws: dict[int, dict]) -> dict[int, dict]:
    """The same payloads with no per-match detail: a double gameweek is one row again."""
    return {g: {"elements": [{"id": e["id"], "stats": e["stats"]} for e in p["elements"]]} for g, p in gws.items()}


def score(rows: list[dict], key: str) -> dict:
    if not rows:
        return {"n": 0}
    err = [r[key] - r["actual"] for r in rows]
    return {"n": len(err), "RMSE": round(math.sqrt(sum(e * e for e in err) / len(err)), 3),
            "bias": round(sum(err) / len(err), 3)}


def paired_rmse(rows: list[dict], new: str = "BLEND", old: str = "NOW", seed: int = 20261230) -> dict:
    """`new` minus `old` in RMSE, resampling whole gameweeks."""
    by_gw: dict[int, list[float]] = {}
    for r in rows:
        t = by_gw.setdefault(r["gw"], [0.0, 0.0, 0])
        t[0] += (r[old] - r["actual"]) ** 2
        t[1] += (r[new] - r["actual"]) ** 2
        t[2] += 1
    gws = list(by_gw.values())

    def diff(sample: list[list[float]]) -> float:
        n = sum(t[2] for t in sample)
        return math.sqrt(sum(t[1] for t in sample) / n) - math.sqrt(sum(t[0] for t in sample) / n)

    rng = random.Random(seed)
    boots = sorted(diff([rng.choice(gws) for _ in gws]) for _ in range(2000))
    return {f"RMSE_{new}minus{old}": round(diff(gws), 3), "bootstrap95CI": [round(boots[50], 3), round(boots[1949], 3)],
            "gameweeks": len(gws), f"gameweeks{new}Better": sum(1 for t in gws if t[1] < t[0])}


def main() -> int:
    raw = {s: fetch_csv(f"{s}/players_raw.csv") for s in sorted({x for pair in SEASONS for x in pair})}
    result: dict = {"priorAppearanceWeight": PRIOR_APPEARANCE_WEIGHT, "tuningSeasons": TUNING_SEASONS, "seasons": {}}
    for season, before in SEASONS:
        etype = {int(p["id"]): int(p["element_type"]) for p in raw[season] if int(p["element_type"]) <= 4}
        gws = payloads(fetch_csv(f"{season}/gws/merged_gw.csv"), set(etype))
        personal = personal_from(raw[season], raw[before])

        def run(data: dict[int, dict], anchor: str = "midpoint") -> list[dict]:
            records, _, fit_reads = mb.walk_forward(mb.GameweekStore(data), etype, personal, anchor=anchor)
            assert not any(x >= g for g, reads in fit_reads.items() for x in reads), "leakage"
            return records

        rows = run(gws)
        doubled = {(g + ahead, e["id"]) for g, p in gws.items() for e in p["elements"] if len(e["explain"]) > 1
                   for ahead in range(1, mb.ROLLING_WINDOW + 1)}
        truth = {(r["gw"], r["id"]): r["actual"] for r in rows}  # per match; the summed run's actuals aren't
        old_rows = [{**r, "actual": truth[r["gw"], r["id"]]} for r in run(summed(gws)) if (r["gw"], r["id"]) in doubled]
        impact = [r for r in rows if r["personal"] and mb.is_impact_sub(r)]
        out = {
            "anchors": {a: score([r for r in run(gws, a) if r["personal"]], "BLEND")
                        for a in ("midpoint", "start", "position")},
            "methods": {m: {"all": score(rows, m), "impactSubs": score(impact, m)}
                        for m in ("NOW", "CAP", "BLEND", "RECENT", "windowMean")},
            "paired": paired_rmse(rows),
            "pairedRecent": paired_rmse(rows, "RECENT", "BLEND"),
            "doublesInWindow": {
                "split": score([r for r in rows if (r["gw"], r["id"]) in doubled], "BLEND"),
                "summed": {**score(old_rows, "BLEND"), "maxPrediction": round(max(r["BLEND"] for r in old_rows), 1)},
            },
        }
        result["seasons"][season] = out
        print(season, json.dumps(out, indent=1))
    OUT_PATH.write_text(json.dumps(result, indent=2, sort_keys=True))
    print(f"-> {OUT_PATH.relative_to(DATA_DIR.parent)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
