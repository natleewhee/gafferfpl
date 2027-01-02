"""U9: freeze this gameweek's model and baseline projections (and FPL's own
``ep_next``, as a third comparison) before the deadline, so they can be scored against reality afterwards (R14, KD3, KTD7).

Writes ``data/predictions/gwNN.json`` inside the ``PREDICTION_WINDOW_HOURS``
window before the upcoming deadline, from the same inputs as the forecast the
app shows. Each run in the window replaces the entry, so what is scored is the
last forecast before the deadline, with its team news. Until GW19 of 2026-27 the
first run in the window was kept, and it left out prior-season and newcomer
rates, so the record scored an older, rougher forecast than the one on screen.
A gameweek whose deadline has already
passed is never logged (it can no longer be predicted before the fact, AE4).
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from engine import baseline, model
from engine.config import PREDICTION_WINDOW_HOURS
from engine.history import ColdStart
from scripts import compute_forecast as cf

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


def hours_until(deadline_iso: str, now: datetime) -> float:
    deadline = datetime.fromisoformat(deadline_iso.replace("Z", "+00:00"))
    return (deadline - now).total_seconds() / 3600.0


def upcoming_event(bootstrap: dict, now: datetime) -> dict | None:
    """The first unfinished gameweek whose deadline is still ahead.

    Not simply "the first unfinished gameweek": FPL marks a gameweek finished
    only once its points are confirmed, which can be after the NEXT deadline
    opens its window. On 4 Dec GW13 was still unfinished while GW14's deadline
    was a day away, so the logger looked at GW13's passed deadline, did nothing,
    and GW14 was never frozen. Festive weeks (deadlines two days apart) make the
    same overlap likely again."""
    return next(
        (
            e
            for e in bootstrap.get("events", [])
            if not e.get("finished") and e.get("deadline_time") and hours_until(e["deadline_time"], now) >= 0
        ),
        None,
    )


def fpl_projection_map(bootstrap: dict, gw: int) -> dict[str, float] | None:
    """FPL's own expected points for ``gw`` (``ep_next``), frozen beside the
    model's so the track record can compare the two on the same weeks.

    ``ep_next`` is for FPL's next gameweek, so this is None unless the
    snapshot's next gameweek is ``gw`` (a snapshot from after the deadline
    would describe the week after)."""
    nxt = next((e.get("id") for e in bootstrap.get("events", []) if e.get("is_next")), None)
    if nxt != gw:
        return None
    out: dict[str, float] = {}
    for el in bootstrap.get("elements", []):
        try:
            out[str(el["id"])] = float(el["ep_next"])
        except (KeyError, TypeError, ValueError):
            continue
    return out or None


def main(now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)

    bootstrap = cf.load_bootstrap()
    if bootstrap is None:
        print("No bootstrap-static snapshot yet — run scripts/snapshot.py first", file=sys.stderr)
        return 1

    event = upcoming_event(bootstrap, now)
    if event is None:
        print("No unfinished gameweek with a deadline ahead — nothing to log")
        return 0

    gw = event["id"]
    remaining = hours_until(event["deadline_time"], now)
    if not (0 <= remaining <= PREDICTION_WINDOW_HOURS):
        print(f"GW{gw} deadline is {remaining:.0f}h away — outside the {PREDICTION_WINDOW_HOURS}h window")
        return 0

    out_path = DATA_DIR / "predictions" / f"gw{gw}.json"
    feature_frame, ctx = cf.build_model_inputs(bootstrap, gw)

    model_map: dict[str, float | None] = {}
    baseline_map: dict[str, float | None] = {}
    for pid, row in feature_frame.iterrows():
        b = baseline.project(row)
        model_map[str(pid)] = model.project(row, gw, ctx)  # always a number now
        baseline_map[str(pid)] = None if isinstance(b, ColdStart) else float(b)

    payload = {
        "gameweek": gw,
        "generatedAt": now.isoformat(),
        "deadline": event["deadline_time"],
        "model": model_map,
        "baseline": baseline_map,
    }
    fpl_map = fpl_projection_map(bootstrap, gw)
    if fpl_map is not None:
        payload["fpl"] = fpl_map
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2, sort_keys=True))
    print(f"GW{gw} predictions frozen ({len(model_map)} players) -> {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
