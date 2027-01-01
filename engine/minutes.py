"""A player's recent matches as his chance of playing and expected minutes.
Shared by the nightly minutes model (scripts/minutes_model.py) and the backtest
(engine/backtest.py). Standard library only, so the snapshot scripts can use it."""

from __future__ import annotations

from engine.config import MINUTES_PRIOR_MATCHES, MINUTES_RECENCY_DECAY

START_MINUTES = 60  # the 2-point appearance, and the clean-sheet minimum


def average_profile(minutes: list[float]) -> dict[str, float]:
    """The plain average of a pile of matches: the prior for one position."""
    n = len(minutes) or 1
    return {
        "expectedMinutes": sum(minutes) / n,
        "pStart": sum(1 for m in minutes if m >= START_MINUTES) / n,
        "pCameo": sum(1 for m in minutes if 0 < m < START_MINUTES) / n,
    }


def recent_profile(minutes: list[float], prior: dict[str, float]) -> dict[str, float]:
    """``minutes`` (one entry per match, oldest first) as a weighted average in
    which the newest match counts most, with ``prior`` as
    ``MINUTES_PRIOR_MATCHES`` extra matches. Same keys as ``prior``."""
    weighted = [(MINUTES_RECENCY_DECAY**back, m) for back, m in enumerate(reversed(minutes))]
    total = sum(w for w, _ in weighted) + MINUTES_PRIOR_MATCHES
    sums = {
        "expectedMinutes": sum(w * m for w, m in weighted),
        "pStart": sum(w for w, m in weighted if m >= START_MINUTES),
        "pCameo": sum(w for w, m in weighted if 0 < m < START_MINUTES),
    }
    return {key: (value + MINUTES_PRIOR_MATCHES * prior[key]) / total for key, value in sums.items()}
