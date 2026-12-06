"""scripts/snapshot_eo.py: Top 1k effective ownership, written once per gameweek."""

from __future__ import annotations

import json
import urllib.error
from datetime import datetime, timezone

import pytest

import scripts.snapshot_eo as eo

NOW = datetime(2026, 12, 5, 11, 0, tzinfo=timezone.utc)


def _boot(gw=12, deadline="2026-12-05T10:30:00Z", current=True):
    return {"events": [
        {"id": gw - 1, "is_current": False, "deadline_time": "2026-11-28T10:30:00Z"},
        {"id": gw, "is_current": current, "deadline_time": deadline},
    ]}


def _pick(el, pos, mult, cap=False):
    return {"element": el, "position": pos, "multiplier": mult, "is_captain": cap, "is_vice_captain": False}


def _picks(entry):
    """Everyone owns 1 (XI) and 100 (bench); odd entries captain 2 and even entries triple-captain it."""
    mult = 3 if entry % 2 == 0 else 2
    return {
        "active_chip": "3xc" if entry % 2 == 0 else None,
        "entry_history": {"event_transfers_cost": 4 if entry % 10 == 0 else 0},
        "picks": [_pick(1, 1, 1), _pick(2, 2, mult, True), _pick(100, 12, 0)],
    }


class Stub:
    def __init__(self, entries=1000, fail=None):
        self.urls: list[str] = []
        self.entries = entries
        self.fail = fail or (lambda url: None)

    def __call__(self, url):
        self.urls.append(url)
        err = self.fail(url)
        if err is not None:
            raise err
        if "/standings/" in url:
            page = int(url.rsplit("=", 1)[1])
            rows = [{"entry": (page - 1) * 50 + i + 1} for i in range(50) if (page - 1) * 50 + i < self.entries]
            return {"standings": {"results": rows, "has_next": page * 50 < self.entries}}
        entry = int(url.split("/entry/")[1].split("/")[0])
        return _picks(entry)


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(eo, "DATA_DIR", tmp_path)
    monkeypatch.setattr(eo, "sleep", lambda s: None)
    stub = Stub()
    monkeypatch.setattr(eo, "fetch", stub)
    return tmp_path, stub, monkeypatch


def _saved(tmp_path, gw=12):
    return json.loads((tmp_path / "eo" / f"top1k-gw{gw}.json").read_text())


def test_writes_the_file_with_eo_from_pick_multipliers(env):
    tmp_path, stub, _ = env
    assert eo.snapshot_eo(_boot(), NOW) is True
    snap = _saved(tmp_path)
    assert snap["gw"] == 12 and snap["n"] == 1000 and snap["asOf"] == "2026-12-05T11:00:00Z"
    # 500 managers captain (x2) and 500 triple-captain (x3): (500*2 + 500*3) / 1000 = 250%
    assert snap["eo"] == {"1": 100.0, "2": 250.0}
    assert "100" not in snap["eo"]  # benched everywhere: EO 0 is not stored
    assert snap["benchOwn"] == {"100": 100.0}
    assert snap["captainPct"] == {"2": 100.0}
    assert snap["chips"] == {"3xc": 50.0}
    assert snap["avgHit"] == 0.4  # 100 of 1000 paid 4


def test_call_count_is_pages_plus_picks_and_under_the_cap(env):
    _, stub, _ = env
    eo.snapshot_eo(_boot(), NOW)
    standings = [u for u in stub.urls if "/leagues-classic/314/standings/?page_standings=" in u]
    picks = [u for u in stub.urls if "/event/12/picks/" in u]
    assert len(standings) == 20 and len(picks) == 1000
    assert len(stub.urls) <= eo.MAX_CALLS


def test_skips_when_the_file_exists(env):
    tmp_path, stub, _ = env
    (tmp_path / "eo").mkdir()
    (tmp_path / "eo" / "top1k-gw12.json").write_text("{}")
    assert eo.snapshot_eo(_boot(), NOW) is False
    assert stub.urls == []
    assert (tmp_path / "eo" / "top1k-gw12.json").read_text() == "{}"


def test_nothing_before_the_deadline_or_without_a_current_event(env):
    tmp_path, stub, _ = env
    assert eo.snapshot_eo(_boot(deadline="2026-12-05T18:30:00Z"), NOW) is False
    assert eo.snapshot_eo(_boot(current=False), NOW) is False
    assert stub.urls == [] and not (tmp_path / "eo").exists()


def test_keeps_only_the_current_and_previous_gameweek(env):
    tmp_path, stub, _ = env
    (tmp_path / "eo").mkdir()
    for g in (9, 10, 11):
        (tmp_path / "eo" / f"top1k-gw{g}.json").write_text("{}")
    eo.snapshot_eo(_boot(), NOW)
    assert sorted(p.name for p in (tmp_path / "eo").iterdir()) == ["top1k-gw11.json", "top1k-gw12.json"]


def test_a_failed_pick_is_skipped_and_lowers_n(env):
    tmp_path, stub, monkeypatch = env
    bad = {7, 8, 9}
    stub.fail = lambda url: urllib.error.HTTPError(url, 404, "nf", {}, None) if any(f"/entry/{b}/" in url for b in bad) else None
    eo.snapshot_eo(_boot(), NOW)
    assert _saved(tmp_path)["n"] == 997


def test_429_is_retried_with_backoff_and_counts_as_calls(env):
    tmp_path, stub, monkeypatch = env
    sleeps = []
    monkeypatch.setattr(eo, "sleep", sleeps.append)
    seen = {"n": 0}

    def fail(url):
        if "/entry/5/" in url and seen["n"] < 2:
            seen["n"] += 1
            return urllib.error.HTTPError(url, 429, "slow", {}, None)

    stub.fail = fail
    eo.snapshot_eo(_boot(), NOW)
    # the two retries count against the 1,020-call cap, so the last two managers are not reached
    assert len(stub.urls) == eo.MAX_CALLS
    assert _saved(tmp_path)["n"] == 998
    assert len([u for u in stub.urls if "/entry/5/" in u]) == 3
    assert 2 in sleeps and 4 in sleeps


def test_call_cap_is_hard(env):
    tmp_path, stub, monkeypatch = env
    stub.fail = lambda url: urllib.error.HTTPError(url, 503, "down", {}, None) if "/entry/3/" in url else None
    monkeypatch.setattr(eo, "MAX_CALLS", 20 + 600)
    eo.snapshot_eo(_boot(), NOW)
    assert len(stub.urls) <= 620


def test_too_few_picks_writes_nothing_so_the_next_run_retries(env):
    tmp_path, stub, _ = env
    stub.fail = lambda url: urllib.error.HTTPError(url, 404, "nf", {}, None) if "/picks/" in url else None
    assert eo.snapshot_eo(_boot(), NOW) is False
    assert not (tmp_path / "eo" / "top1k-gw12.json").exists()


def test_write_is_atomic_no_tmp_left_behind(env):
    tmp_path, *_ = env
    eo.snapshot_eo(_boot(), NOW)
    assert [p.name for p in (tmp_path / "eo").iterdir()] == ["top1k-gw12.json"]


def test_bench_boost_bench_players_count_as_owned_not_benched():
    payloads = [{"active_chip": "bboost", "entry_history": {"event_transfers_cost": 0},
                 "picks": [_pick(1, 1, 1), _pick(100, 12, 1)]}]
    snap = eo.build_snapshot(12, payloads, "t")
    assert snap["eo"] == {"1": 100.0, "100": 100.0} and snap["benchOwn"] == {}
    assert snap["chips"] == {"bboost": 100.0}


def test_fpl_refusing_everything_aborts_within_the_threshold_and_writes_nothing(env, capsys):
    tmp_path, stub, _ = env
    stub.fail = lambda url: urllib.error.HTTPError(url, 503, "down", {}, None)
    assert eo.snapshot_eo(_boot(), NOW) is False  # no exception: the script exits 0
    # each failed call is retried (4 requests), so 10 failed calls are at most 40 requests, not ~1,020
    assert len(stub.urls) <= eo.MAX_CONSECUTIVE_FAILURES * eo.ATTEMPTS
    assert not (tmp_path / "eo" / "top1k-gw12.json").exists()
    assert "FPL keeps refusing" in capsys.readouterr().err


def test_refusing_picks_after_standings_aborts_after_ten_calls(env):
    tmp_path, stub, _ = env
    stub.fail = lambda url: urllib.error.HTTPError(url, 403, "no", {}, None) if "/picks/" in url else None
    assert eo.snapshot_eo(_boot(), NOW) is False
    assert len([u for u in stub.urls if "/picks/" in u]) == eo.MAX_CONSECUTIVE_FAILURES
    assert not (tmp_path / "eo" / "top1k-gw12.json").exists()


def test_intermittent_failures_do_not_trigger_the_abort(env):
    tmp_path, stub, _ = env
    stub.fail = lambda url: (
        urllib.error.HTTPError(url, 404, "nf", {}, None)
        if "/picks/" in url and int(url.split("/entry/")[1].split("/")[0]) % 3 == 0 else None
    )
    assert eo.snapshot_eo(_boot(), NOW) is True
    assert _saved(tmp_path)["n"] == 1000 - 333


def test_nine_failures_in_a_row_then_success_does_not_abort(env):
    tmp_path, stub, _ = env
    stub.fail = lambda url: (
        urllib.error.HTTPError(url, 404, "nf", {}, None)
        if "/picks/" in url and 10 <= int(url.split("/entry/")[1].split("/")[0]) <= 18 else None
    )
    assert eo.snapshot_eo(_boot(), NOW) is True
    assert _saved(tmp_path)["n"] == 991
