"""Replay the headline transfer advice against real points, on this season's own
frozen pre-deadline forecasts (``data/forecast/gw*.json``).

    python -m scripts.transfer_replay [--squads 30] [--horizons 1,3]

Random strong squads start at GW4 and follow the advice every week: the best
0-3 transfers by projected points over the horizon, net of hits, free transfers
banked as FPL does. Each week's XI and captain are the model's, scored on real
points with autosubs. Selling prices are the week's price, and chips are
ignored; both apply equally to every horizon. The first horizon is the one the
rest are compared with. Squads share the same weeks, so the standard error
describes squad-to-squad spread, not how another season would go.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import statistics as st
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

from engine.config import FT_MAX_BANKED, TRANSFER_ADVICE_GWS
from engine.optimise import solve_squad
from engine.squad import best_xi

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
FIRST_GW = 4  # the first forecast that carries a multi-week pool
MIN_BY_TYPE = {1: 1, 2: 3, 3: 2, 4: 1}
# per position, how many candidates to keep by total, by value and by price
CANDIDATES = {1: 4, 2: 13, 3: 15, 4: 8}


@lru_cache(None)
def forecast_pool(gw: int) -> list[dict]:
    return json.loads((DATA_DIR / "forecast" / f"gw{gw}.json").read_text())["pool"]


@lru_cache(None)
def actuals(gw: int) -> dict[int, tuple[int, int]]:
    live = json.loads((DATA_DIR / "event-live" / f"gw{gw}.json").read_text())
    return {e["id"]: (e["stats"]["total_points"], e["stats"]["minutes"]) for e in live["elements"]}


def replayable_gameweeks() -> list[int]:
    gws = []
    gw = FIRST_GW
    while (DATA_DIR / "event-live" / f"gw{gw}.json").exists() and (DATA_DIR / "forecast" / f"gw{gw}.json").exists():
        gws.append(gw)
        gw += 1
    return gws


def candidates(pool: list[dict], held, horizon: int) -> list[dict]:
    """The held players plus the likeliest buys, so a solve takes a fraction of a second."""
    total = lambda p: sum(p["perGameweek"][:horizon])  # noqa: E731
    keep = set(held)
    for et, n in CANDIDATES.items():
        rows = [p for p in pool if p["elementType"] == et]
        for key, size in ((total, n), (lambda p: total(p) / p["price"], n), (lambda p: -p["price"], 3)):
            keep |= {p["id"] for p in sorted(rows, key=key, reverse=True)[:size]}
    return [p for p in pool if p["id"] in keep]


def score(squad: dict[int, int], xp: dict[int, float], actual: dict[int, tuple[int, int]]) -> int:
    """Real points of the model's XI and captain from ``squad`` (id -> element type), after autosubs."""
    rows = [{"id": i, "element_type": et, "projected": xp.get(i, 0.0)} for i, et in squad.items()]
    starters, benched = best_xi(rows)
    xi = [r["id"] for r in starters]
    bench = [r["id"] for r in benched]
    armband = sorted(xi, key=lambda i: -xp.get(i, 0.0))[:2]
    played = lambda i: actual.get(i, (0, 0))[1] > 0  # noqa: E731
    for out in [i for i in xi if not played(i)]:
        for sub in bench:
            if sub in xi or not played(sub) or (squad[out] == 1) != (squad[sub] == 1):
                continue
            trial = [i for i in xi if i != out] + [sub]
            if all(sum(squad[i] == et for i in trial) >= lo for et, lo in MIN_BY_TYPE.items()):
                xi = trial
                break
    captain = next((i for i in armband if played(i)), None)
    return sum(actual.get(i, (0, 0))[0] for i in xi) + (actual[captain][0] if captain is not None else 0)


def starting_squad(seed: int, gw: int) -> tuple[dict[int, int], float]:
    """A strong GBP 100m squad, varied by noise on each player's projection."""
    rng = random.Random(seed)
    pool = [
        {**p, "perGameweek": [sum(p["perGameweek"][:5]) * math.exp(rng.gauss(0, 0.35))]} for p in forecast_pool(gw)
    ]
    result = solve_squad(candidates(pool, [], 1), held=[], bank=100.0, free_transfers=0, horizon_gws=1, unlimited=True)
    by_id = {p["id"]: p for p in pool}
    return (
        {i: by_id[i]["elementType"] for i in result.squad_ids},
        round(100 - sum(by_id[i]["price"] for i in result.squad_ids), 1),
    )


def replay(seed: int, horizon: int) -> tuple[int, int, int]:
    """(points net of hits, transfers, hits) for one squad following one horizon's advice."""
    gws = replayable_gameweeks()
    squad, bank = starting_squad(seed, gws[0])
    ft, total, transfers, hits = 1, 0, 0, 0
    last_row: dict[int, dict] = {}
    for gw in gws:
        pool = forecast_pool(gw)
        by_id = {p["id"]: p for p in pool}
        # a held player who has left: 0 xP at his last price
        gone = [{**last_row[i], "perGameweek": [0.0] * 7} for i in squad if i not in by_id]
        rows = {p["id"]: {**p, "sellPrice": p["price"]} for p in [*pool, *gone]}
        options = [
            solve_squad(
                candidates(list(rows.values()), squad, horizon),
                held=list(squad), bank=bank, free_transfers=ft, horizon_gws=horizon, max_transfers=k,
            )
            for k in range(4)
        ]
        move = max((o for o in options if o.feasible), key=lambda o: o.net_points)
        made = len(move.transfers_out)
        bank += sum(rows[i]["price"] for i in move.transfers_out) - sum(rows[i]["price"] for i in move.transfers_in)
        bank = round(bank, 1)
        squad = {i: rows[i]["elementType"] for i in move.squad_ids}
        last_row = {i: rows[i] for i in squad}
        ft = min(FT_MAX_BANKED, max(0, ft - made) + 1)
        transfers += made
        hits += move.hit_cost // 4
        total += score(squad, {i: rows[i]["perGameweek"][0] for i in squad}, actuals(gw)) - move.hit_cost
    return total, transfers, hits


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Replay transfer advice against real points.")
    parser.add_argument("--squads", type=int, default=30)
    parser.add_argument("--horizons", default=f"1,{TRANSFER_ADVICE_GWS}", help="comma-separated, reference first")
    args = parser.parse_args(argv)
    horizons = [int(h) for h in args.horizons.split(",")]
    jobs = [(s, h) for h in horizons for s in range(args.squads)]
    with ProcessPoolExecutor() as pool:
        results = dict(zip(jobs, pool.map(replay, *zip(*jobs))))
    gws = replayable_gameweeks()
    print(f"GW{gws[0]}-{gws[-1]}, {args.squads} squads")
    for h in horizons:
        rows = [results[(s, h)] for s in range(args.squads)]
        diff = [results[(s, h)][0] - results[(s, horizons[0])][0] for s in range(args.squads)]
        se = st.stdev(diff) / len(diff) ** 0.5 if len(diff) > 1 else 0.0
        print(
            f"  {h} GW: {st.mean(r[0] for r in rows):.1f} pts, {st.mean(r[1] for r in rows):.1f} transfers, "
            f"{st.mean(r[2] for r in rows):.1f} hits; {st.mean(diff):+.1f} vs {horizons[0]} GW (se {se:.1f}, "
            f"better for {sum(d > 0 for d in diff)})"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
