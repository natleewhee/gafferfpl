"""Says whether the forecast should be rebuilt now. Run every half hour by rebuild-check.yml.

GitHub starts scheduled runs hours late and skips many of them, so one daily run often left the app
without next gameweek's advice until the day after a deadline, or on news from the morning before one.
This decides from what is committed: when the forecast was built, and the gameweek deadlines.

Standard library only, so the workflow needs no install. Prints the reason, and writes due=true/false
to $GITHUB_OUTPUT.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# FPL is down for up to about an hour after a deadline; the new squads are public after that.
AFTER_DEADLINE = timedelta(minutes=75)
# (time left to the deadline, oldest forecast allowed), nearest first
BEFORE_DEADLINE = ((timedelta(hours=4), timedelta(hours=3)), (timedelta(hours=24), timedelta(hours=6)))
OTHERWISE = timedelta(hours=22)
# after a failed run, wait this long, so a broken build isn't retried (and reported) every half hour
RETRY_AFTER = timedelta(hours=6)


def parse_time(text: str) -> datetime:
    when = datetime.fromisoformat(text.replace("Z", "+00:00"))
    return when if when.tzinfo else when.replace(tzinfo=timezone.utc)


def due_reason(now: datetime, built: datetime | None, deadlines: list[datetime]) -> str | None:
    """Why a rebuild is due, or None when the forecast is recent enough."""
    if built is None:
        return "there is no forecast yet"
    for deadline in deadlines:
        if built < deadline + AFTER_DEADLINE <= now:
            return f"the {deadline:%d %b %H:%M} UTC deadline has passed since the last build"
    age = now - built
    upcoming = min((d for d in deadlines if d > now), default=None)
    if upcoming is not None:
        for left, oldest in BEFORE_DEADLINE:
            if upcoming - now <= left:
                if age >= oldest:
                    return f"the deadline is near and the forecast is {age.total_seconds() / 3600:.0f} hours old"
                return None
    if age >= OTHERWISE:
        return f"the forecast is {age.total_seconds() / 3600:.0f} hours old"
    return None


def blocked_reason(now: datetime, last_run: dict | None) -> str | None:
    """Why not to start a run even if one is due: one is going, or the last one just failed."""
    if not last_run:
        return None
    if last_run.get("status") != "completed":
        return "a rebuild is already going"
    if last_run.get("conclusion") != "success" and now - parse_time(last_run["created_at"]) < RETRY_AFTER:
        return "the last rebuild didn't succeed; waiting before trying again"
    return None


def last_built(data_dir: Path = DATA_DIR) -> datetime | None:
    times = [json.loads(p.read_text()).get("generatedAt") for p in (data_dir / "forecast").glob("gw*.json")]
    return max((parse_time(t) for t in times if t), default=None)


def deadlines_from(data_dir: Path = DATA_DIR) -> list[datetime]:
    files = sorted((data_dir / "bootstrap-static").glob("*.json"))
    if not files:
        return []
    events = json.loads(files[-1].read_text()).get("events", [])
    return [parse_time(e["deadline_time"]) for e in events if e.get("deadline_time")]


def main(now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)
    last_run = json.loads(os.environ.get("LAST_RUN") or "null")
    why = due_reason(now, last_built(), deadlines_from())
    blocked = blocked_reason(now, last_run) if why else None
    due = bool(why) and not blocked
    print(f"rebuild {'due' if due else 'not due'}: {blocked or why or 'the forecast is recent enough'}")
    if out := os.environ.get("GITHUB_OUTPUT"):
        with open(out, "a") as f:
            f.write(f"due={'true' if due else 'false'}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
