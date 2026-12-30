"""Reading FPL's event-live payloads. Standard library only, so the snapshot scripts can use it."""

from __future__ import annotations


def match_minutes(element: dict) -> list[int]:
    """One event-live element's minutes, one entry per MATCH.

    `stats` sums a double gameweek, so two full matches read as one 180-minute game and
    expectedMinutes (a per-match figure downstream) went as high as 110. `explain` keeps the matches
    apart. A blank gameweek has no matches, so it gives no rows rather than a 0 that reads as "was
    left out". Falls back to the summed row if `explain` is missing or doesn't add up."""
    total = element.get("stats", {}).get("minutes", 0) or 0
    explain = element.get("explain")
    if explain is None:
        return [total]
    per_match = [
        sum(s.get("value", 0) for s in fixture.get("stats", []) if s.get("identifier") == "minutes")
        for fixture in explain
    ]
    return per_match if sum(per_match) == total else [total]
