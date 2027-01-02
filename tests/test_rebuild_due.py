"""When rebuild-check.yml starts a forecast rebuild."""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import yaml

from scripts import rebuild_due
from scripts.rebuild_due import blocked_reason, due_reason

DEADLINE = datetime(2027, 1, 1, 18, 30, tzinfo=timezone.utc)
NEXT = DEADLINE + timedelta(days=5)


def hours(n: float) -> timedelta:
    return timedelta(hours=n)


@pytest.mark.parametrize(
    "now, built, due",
    [
        (DEADLINE + hours(2), DEADLINE - hours(1), True),  # passed since the build
        (DEADLINE + hours(1), DEADLINE - hours(1), False),  # FPL may still be updating
        (DEADLINE + hours(4), DEADLINE + hours(2), False),  # already rebuilt after it
        (DEADLINE + hours(4), DEADLINE + hours(0.5), True),  # built before the new squads were public
        (DEADLINE - hours(20), DEADLINE - hours(27), True),  # day before: 7 hours old
        (DEADLINE - hours(20), DEADLINE - hours(25), False),
        (DEADLINE - hours(3), DEADLINE - hours(7), True),  # last hours: 4 hours old
        (DEADLINE - hours(3), DEADLINE - hours(5), False),
        (DEADLINE + hours(50), DEADLINE + hours(30), False),  # quiet days: about once a day
        (DEADLINE + hours(53), DEADLINE + hours(30), True),
    ],
)
def test_due(now, built, due):
    assert bool(due_reason(now, built, [DEADLINE, NEXT])) is due


def test_due_without_a_forecast_or_any_deadline_left():
    assert due_reason(DEADLINE, None, [])
    assert due_reason(NEXT + hours(40), NEXT + hours(10), [DEADLINE, NEXT])
    assert not due_reason(NEXT + hours(20), NEXT + hours(10), [DEADLINE, NEXT])


def test_a_running_or_just_failed_rebuild_is_not_started_again():
    run = {"status": "completed", "conclusion": "failure", "created_at": "2027-01-01T18:30:00Z"}
    assert blocked_reason(DEADLINE + hours(2), run)
    assert not blocked_reason(DEADLINE + hours(7), run)
    assert not blocked_reason(DEADLINE + hours(2), {**run, "conclusion": "success"})
    assert blocked_reason(DEADLINE + hours(20), {**run, "status": "queued", "conclusion": None})
    assert not blocked_reason(DEADLINE, None)


def test_main_reads_the_committed_files_and_reports(tmp_path: Path, monkeypatch):
    (tmp_path / "forecast").mkdir()
    (tmp_path / "bootstrap-static").mkdir()
    (tmp_path / "forecast" / "gw19.json").write_text(json.dumps({"generatedAt": "2027-01-01T10:52:00+00:00"}))
    (tmp_path / "forecast" / "gw18.json").write_text(json.dumps({"generatedAt": "2026-12-29T10:00:00+00:00"}))
    (tmp_path / "bootstrap-static" / "2027-01-01.json").write_text(
        json.dumps({"events": [{"deadline_time": "2027-01-01T18:30:00Z"}]})
    )
    monkeypatch.setattr(rebuild_due.last_built, "__defaults__", (tmp_path,))
    monkeypatch.setattr(rebuild_due.deadlines_from, "__defaults__", (tmp_path,))
    out = tmp_path / "out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    monkeypatch.setenv("LAST_RUN", json.dumps({"status": "completed", "conclusion": "success", "created_at": "2027-01-01T10:49:11Z"}))
    rebuild_due.main(DEADLINE + hours(2))
    rebuild_due.main(DEADLINE - hours(6))
    assert out.read_text() == "due=true\ndue=false\n"


def test_the_check_only_starts_the_rebuild_when_due():
    path = Path(__file__).resolve().parent.parent / ".github" / "workflows" / "rebuild-check.yml"
    data = yaml.safe_load(path.read_text())
    assert data["permissions"] == {"contents": "read", "actions": "write"}
    assert data["concurrency"]["group"] != "snapshot", "a check must never push a saved transfer's run out of the queue"
    start = data["jobs"]["check"]["steps"][-1]
    assert start["if"] == "steps.decide.outputs.due == 'true'"
    assert "dispatches" in start["run"]
