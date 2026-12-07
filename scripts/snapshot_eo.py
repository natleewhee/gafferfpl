"""Top 1k effective ownership (EO) for the gameweek in play, written once per gameweek.

Once a gameweek's deadline has passed, every manager's picks for it are public. This reads the top 1,000
of the overall league (id 314), works out each player's effective ownership among them and writes
data/eo/top1k-gw{N}.json (the shape is EoSnapshotFile in src/lib/eoTypes.ts). An existing file is never
rewritten, and only the current and previous gameweek's files are kept. Stdlib only.

EO of a player = 100 x (sum of the managers' multipliers for him) / managers read. The multiplier is
FPL's own `multiplier` on each pick: 0 benched, 1 in the XI (or on the bench under Bench Boost),
2 captain, 3 triple-captain. Cost: 1 bootstrap call (not counted below), 20 standings pages and up to
1,000 picks calls, ~0.2 s apart; MAX_CALLS caps those, retries included.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

FPL_BASE = "https://fantasy.premierleague.com/api"
DATA_DIR = Path(__file__).resolve().parent.parent / "data"
LEAGUE_ID = 314  # the overall league
STANDINGS_PAGES = 20  # 50 per page -> the top 1,000
MAX_CALLS = 1020  # standings + picks requests, retries included
MAX_CONSECUTIVE_FAILURES = 10  # calls failed in a row (after their own retries) before the run gives up
MIN_N = 500  # fewer successful picks than this and the snapshot is not written (the next run tries again)
PAUSE_S = 0.2
RETRY_STATUSES = {429, 500, 502, 503, 504}
ATTEMPTS = 4
CHIP_KEYS = ("3xc", "bboost", "freehit", "wildcard", "manager")


class CallBudgetExceeded(RuntimeError):
    pass


class RunAborted(RuntimeError):
    """FPL keeps refusing: stop instead of spending the whole call budget."""


_calls = 0
_streak = 0  # failed calls in a row


def sleep(seconds: float) -> None:
    time.sleep(seconds)


def fetch(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "gafferfpl-snapshotter/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def fetch_counted(url: str) -> dict:
    """One FPL call under the hard cap, retried with backoff on 429 and 5xx (each retry counts).
    MAX_CONSECUTIVE_FAILURES failed calls in a row abort the run (RunAborted)."""
    global _streak
    try:
        result = _fetch_with_retries(url)
    except CallBudgetExceeded:
        raise
    except Exception:
        _streak += 1
        if _streak >= MAX_CONSECUTIVE_FAILURES:
            raise RunAborted(f"{_streak} calls in a row failed, last: {url}")
        raise
    _streak = 0
    return result


def _fetch_with_retries(url: str) -> dict:
    global _calls
    for attempt in range(1, ATTEMPTS + 1):
        if _calls >= MAX_CALLS:
            raise CallBudgetExceeded(f"{MAX_CALLS} calls used")
        _calls += 1
        try:
            return fetch(url)
        except urllib.error.HTTPError as exc:
            if exc.code not in RETRY_STATUSES or attempt == ATTEMPTS:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == ATTEMPTS:
                raise
        sleep(2 ** attempt)  # 2, 4, 8 s
    raise AssertionError("unreachable")


def eo_path(gw: int) -> Path:
    return DATA_DIR / "eo" / f"top1k-gw{gw}.json"


def current_gameweek(bootstrap: dict, now: datetime) -> int | None:
    """The current event, once its deadline has passed (until then its picks are private)."""
    for e in bootstrap.get("events", []):
        if not e.get("is_current"):
            continue
        deadline = e.get("deadline_time")
        if not deadline:
            return None
        try:
            when = datetime.fromisoformat(deadline.replace("Z", "+00:00"))
        except ValueError:
            return None
        return e["id"] if when <= now else None
    return None


def top_entry_ids() -> list[int]:
    ids: list[int] = []
    seen: set[int] = set()
    for page in range(1, STANDINGS_PAGES + 1):
        try:
            data = fetch_counted(f"{FPL_BASE}/leagues-classic/{LEAGUE_ID}/standings/?page_standings={page}")
        except (CallBudgetExceeded, RunAborted):
            raise
        except Exception as exc:  # noqa: BLE001 - a missing page just means fewer managers
            print(f"standings page {page}: failed ({exc}) -- continuing", file=sys.stderr)
            sleep(PAUSE_S)
            continue
        standings = data.get("standings", {})
        for row in standings.get("results", []):
            entry = row.get("entry")
            if isinstance(entry, int) and entry not in seen:
                seen.add(entry)
                ids.append(entry)
        sleep(PAUSE_S)
        if not standings.get("has_next", True):
            break
    return ids


def one_decimal(x: float) -> float:
    return round(x + 1e-9, 1)


def build_snapshot(gw: int, picks_by_entry: list[dict], as_of: str) -> dict:
    """The EoSnapshotFile for the managers whose picks were read (`picks_by_entry`: FPL picks payloads)."""
    n = len(picks_by_entry)
    mult_sum: dict[int, int] = {}
    bench: dict[int, int] = {}
    captains: dict[int, int] = {}
    chips: dict[str, int] = {}
    hits = 0
    for payload in picks_by_entry:
        for pick in payload.get("picks", []):
            el, mult = pick["element"], int(pick.get("multiplier", 0))
            if mult > 0:
                mult_sum[el] = mult_sum.get(el, 0) + mult
            elif pick.get("position", 0) >= 12:
                bench[el] = bench.get(el, 0) + 1
            if pick.get("is_captain"):
                captains[el] = captains.get(el, 0) + 1
        chip = payload.get("active_chip")
        if chip:
            chips[chip] = chips.get(chip, 0) + 1
        hits += int((payload.get("entry_history") or {}).get("event_transfers_cost") or 0)

    def pct(counts: dict) -> dict[str, float]:
        out = {str(k): one_decimal(100 * v / n) for k, v in sorted(counts.items())}
        return {k: v for k, v in out.items() if v > 0}

    return {
        "gw": gw,
        "asOf": as_of,
        "n": n,
        "eo": pct(mult_sum),
        "benchOwn": pct(bench),
        "captainPct": pct(captains),
        "chips": {k: v for k, v in pct(chips).items()},
        "avgHit": one_decimal(hits / n) if n else 0.0,
    }


def write_atomic(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(payload, indent=1, sort_keys=True) + "\n")
    os.replace(tmp, path)


def prune(gw: int) -> None:
    """Keep only this gameweek's file and the previous one's."""
    for f in (DATA_DIR / "eo").glob("top1k-gw*.json"):
        digits = f.stem.removeprefix("top1k-gw")
        if digits.isdigit() and int(digits) not in (gw, gw - 1):
            f.unlink()
            print(f"eo: removed {f.name}")


def snapshot_eo(bootstrap: dict, now: datetime | None = None) -> bool:
    """Write the file for the gameweek in play if its deadline has passed and we have none. True if written."""
    global _calls, _streak
    now = now or datetime.now(timezone.utc)
    gw = current_gameweek(bootstrap, now)
    if gw is None:
        print("eo: no gameweek past its deadline, nothing to do")
        return False
    prune(gw)
    out = eo_path(gw)
    if out.exists():
        print(f"eo: {out.name} already exists, nothing to do")
        return False

    _calls = 0
    _streak = 0
    try:
        return _read_and_write(gw, out, now)
    except RunAborted as exc:
        print(f"eo: aborted after {_calls} calls, nothing written: FPL keeps refusing ({exc})", file=sys.stderr)
        return False


def _read_and_write(gw: int, out: Path, now: datetime) -> bool:
    ids = top_entry_ids()
    if not ids:
        print("eo: no standings read, giving up for now", file=sys.stderr)
        return False
    reads: list[dict] = []
    for entry in ids:
        try:
            payload = fetch_counted(f"{FPL_BASE}/entry/{entry}/event/{gw}/picks/")
            if payload.get("picks"):
                reads.append(payload)
        except CallBudgetExceeded:
            print("eo: call cap reached", file=sys.stderr)
            break
        except RunAborted:
            raise
        except Exception as exc:  # noqa: BLE001 - skip this manager; n only counts the ones we read
            print(f"eo: picks for {entry} failed ({exc}) -- skipped", file=sys.stderr)
        sleep(PAUSE_S)
    if len(reads) < MIN_N:
        print(f"eo: only {len(reads)} of {len(ids)} picks read, not writing", file=sys.stderr)
        return False
    snap = build_snapshot(gw, reads, now.strftime("%Y-%m-%dT%H:%M:%SZ"))
    write_atomic(out, snap)
    print(f"eo gw{gw}: n={snap['n']}, {len(snap['eo'])} players, {_calls} calls -> {out}")
    return True


def main() -> int:
    try:
        bootstrap = fetch(f"{FPL_BASE}/bootstrap-static/")
    except Exception as exc:  # noqa: BLE001
        print(f"eo: bootstrap-static failed ({exc})", file=sys.stderr)
        return 1
    try:
        snapshot_eo(bootstrap)
    except Exception as exc:  # noqa: BLE001
        print(f"eo: FAILED - {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
