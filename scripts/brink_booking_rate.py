"""How often a player one yellow card from a ban is booked in their next match.

Reads the archived per-gameweek rows in data/history/<season>/gwN.json and, for
every player on 4 yellows going into a match at or before GW19 (the 5-yellow
cut-off), counts whether he was booked in it. engine.config.BRINK_BOOKING_RATE
comes from this.

    python -m scripts.brink_booking_rate
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEASONS = ["2022-23", "2023-24", "2024-25", "2025-26"]
CUTOFF_GW = 19
POSITIONS = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}


def brink_counts(seasons: list[str] = SEASONS, root: Path = ROOT) -> dict[int, tuple[int, int]]:
    """Element type -> (player-matches on 4 yellows, of which booked)."""
    counts: dict[int, list[int]] = {}
    for season in seasons:
        rows_by_gw: dict[int, list[dict]] = {}
        for path in (root / "data" / "history" / season).glob("gw*.json"):
            doc = json.loads(path.read_text())
            rows_by_gw[int(doc["gw"])] = doc["rows"]
        yellows: dict[int, int] = {}
        for gw in sorted(rows_by_gw):
            week: dict[int, list[int]] = {}
            for r in rows_by_gw[gw]:
                agg = week.setdefault(r["historical_id"], [0, 0, int(r.get("element_type") or 0)])
                agg[0] += int(r.get("yellow_cards") or 0)
                agg[1] += int(r.get("minutes") or 0)
            for pid, (booked, minutes, et) in week.items():
                if gw <= CUTOFF_GW and yellows.get(pid, 0) == 4 and minutes > 0:
                    c = counts.setdefault(et, [0, 0])
                    c[0] += 1
                    c[1] += booked > 0
                yellows[pid] = yellows.get(pid, 0) + booked
    return {et: (n, k) for et, (n, k) in counts.items()}


def main() -> int:
    for et, (n, k) in sorted(brink_counts().items()):
        print(f"{POSITIONS.get(et, et)}: booked in {k} of {n} ({k / n:.1%})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
