"""Every GitHub Actions workflow must still parse: a mis-indented line in a `run: |` block
ends the block early, and then the workflow never starts at all (scheduled or dispatched)."""

from pathlib import Path

import pytest
import yaml

WORKFLOWS = sorted((Path(__file__).resolve().parent.parent / ".github" / "workflows").glob("*.yml"))


@pytest.mark.parametrize("path", WORKFLOWS, ids=lambda p: p.name)
def test_workflow_parses(path: Path) -> None:
    data = yaml.safe_load(path.read_text())
    assert isinstance(data, dict) and data.get("jobs"), f"{path.name} has no jobs"


def test_snapshot_commit_step_keeps_its_push_retry() -> None:
    data = yaml.safe_load((WORKFLOWS[0].parent / "snapshot.yml").read_text())
    step = next(s for s in data["jobs"]["snapshot"]["steps"] if s.get("name") == "Commit snapshot")
    script = step["run"]
    assert "git pull --rebase -X theirs" in script
    assert "Could not push after 4 attempts" in script, "the retry loop must stay inside the step"


def _eo_workflow() -> dict:
    data = yaml.safe_load((WORKFLOWS[0].parent / "eo-snapshot.yml").read_text())
    data["on"] = data.pop(True, data.get("on"))  # YAML reads a bare `on:` key as True
    return data


def test_eo_snapshot_trigger_concurrency_and_permissions() -> None:
    data = _eo_workflow()
    assert data["on"]["schedule"] == [{"cron": "17 10-20 * * *"}]
    assert "workflow_dispatch" in data["on"]
    assert data["concurrency"]["group"] == "eo-snapshot"
    assert data["permissions"] == {"contents": "write"}


def test_eo_snapshot_runs_the_script_with_no_pip_install_and_commits_only_data_eo() -> None:
    steps = _eo_workflow()["jobs"]["eo-snapshot"]["steps"]
    runs = "\n".join(s.get("run", "") for s in steps)
    assert "python scripts/snapshot_eo.py" in runs
    assert "pip install" not in runs
    assert next(s for s in steps if "checkout" in s.get("uses", ""))["with"]["ref"] == "${{ github.ref_name }}"
    assert next(s for s in steps if "setup-python" in s.get("uses", ""))["with"]["python-version"] == "3.12"
    commit = next(s for s in steps if s.get("name") == "Commit EO snapshot")["run"]
    assert "git add data/eo/" in commit and "git add data/\n" not in commit
    assert "git pull --rebase -X theirs" in commit
    assert "for attempt in 1 2 3 4" in commit
    assert "Could not push after 4 attempts" in commit, "the retry loop must stay inside the step"
