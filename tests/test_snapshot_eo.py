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


# ---- Overall: a random sample of ~500 managers from 10 random standings pages -------------------------

TOTAL = 12_000_000  # ranked_count -> 240,000 standings pages


def _boot_overall(**kw):
    b = _boot(**kw)
    b["events"][1]["ranked_count"] = TOTAL
    return b


class OverallStub(Stub):
    """Standings page P holds entries P*1000+1 .. P*1000+50, unless `empty` says the page has none."""

    def __init__(self, empty=lambda page: False, **kw):
        super().__init__(**kw)
        self.empty = empty
        self.no_picks = lambda entry: False  # picks answered with nothing (a private or missing team)

    def __call__(self, url):
        page = int(url.rsplit("=", 1)[1]) if "/standings/" in url else 0
        if "/picks/" in url and self.no_picks(int(url.split("/entry/")[1].split("/")[0])):
            self.urls.append(url)
            return {"picks": []}
        if page <= 20:  # top-1k pages and picks: the plain Stub (records the url, applies `fail`)
            return Stub.__call__(self, url)
        self.urls.append(url)
        err = self.fail(url)
        if err is not None:
            raise err
        if self.empty(page):
            return {"standings": {"results": [], "has_next": False}}
        return {"standings": {"results": [{"entry": page * 1000 + i} for i in range(1, 51)], "has_next": True}}


@pytest.fixture
def ov(tmp_path, monkeypatch):
    monkeypatch.setattr(eo, "DATA_DIR", tmp_path)
    monkeypatch.setattr(eo, "sleep", lambda s: None)
    stub = OverallStub()
    monkeypatch.setattr(eo, "fetch", stub)
    return tmp_path, stub, monkeypatch


def _std(stub):
    return [int(u.rsplit("=", 1)[1]) for u in stub.urls if "/standings/" in u]


def _overall(tmp_path, gw=12):
    return json.loads((tmp_path / "eo" / f"overall-gw{gw}.json").read_text())


def test_draw_pages_is_seeded_distinct_and_in_range():
    pages = eo.draw_pages(12, TOTAL)
    assert pages == eo.draw_pages(12, TOTAL)  # a retry draws the same pages
    assert pages != eo.draw_pages(13, TOTAL)
    assert len(pages) == eo.OVERALL_PAGES + eo.MAX_REPLACEMENTS == len(set(pages))
    assert all(1 <= p <= 240_000 for p in pages)


def test_draw_pages_handles_a_tiny_league():
    assert sorted(eo.draw_pages(3, 120)) == [1, 2, 3]  # ceil(120/50) = 3 pages, all of them
    assert eo.draw_pages(3, 1) == [1]


def test_ranked_total_prefers_ranked_count_and_falls_back_to_total_players():
    b = _boot_overall()
    assert eo.ranked_total(b, 12) == TOTAL
    b2 = _boot()
    assert eo.ranked_total(b2, 12) is None
    b2["total_players"] = 11_000_000
    assert eo.ranked_total(b2, 12) == 11_000_000
    b2["events"][1]["ranked_count"] = 0
    assert eo.ranked_total(b2, 12) == 11_000_000


def test_writes_overall_from_ten_sampled_pages(ov):
    tmp_path, stub, _ = ov
    assert eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",)) is True
    snap = _overall(tmp_path)
    assert snap["gw"] == 12 and snap["n"] == 500 and snap["asOf"] == "2026-12-05T11:00:00Z"
    assert snap["eo"] == {"1": 100.0, "2": 250.0}
    assert _std(stub) == eo.draw_pages(12, TOTAL)[:10]
    assert len([u for u in stub.urls if "/picks/" in u]) == 500
    assert len(stub.urls) == 510 <= eo.MAX_CALLS_OVERALL
    assert not (tmp_path / "eo" / "top1k-gw12.json").exists()


def test_an_empty_page_is_replaced_by_the_next_drawn_page(ov):
    tmp_path, stub, _ = ov
    drawn = eo.draw_pages(12, TOTAL)
    stub.empty = lambda page: page in (drawn[2], drawn[5])
    eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",))
    assert _std(stub) == drawn[:12]
    assert _overall(tmp_path)["n"] == 500


def test_at_most_five_replacements(ov):
    tmp_path, stub, _ = ov
    drawn = eo.draw_pages(12, TOTAL)
    stub.empty = lambda page: page in drawn[:8]  # 8 empty: only 5 replacements allowed
    eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",))
    assert _std(stub) == drawn  # 15 pages, never a 16th
    assert _overall(tmp_path)["n"] == 350  # 7 usable pages


def test_a_failing_page_counts_as_a_replacement(ov):
    tmp_path, stub, _ = ov
    drawn = eo.draw_pages(12, TOTAL)
    stub.fail = lambda url: urllib.error.HTTPError(url, 404, "nf", {}, None) if url.endswith(f"={drawn[0]}") else None
    eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",))
    assert _overall(tmp_path)["n"] == 500


def test_short_pages_are_used_as_they_are(ov):
    tmp_path, stub, monkeypatch = ov
    monkeypatch.setattr(eo, "MIN_N_OVERALL", 1)
    monkeypatch.setattr(eo, "fetch", lambda url: (
        {"standings": {"results": [{"entry": 7000 + int(url.rsplit("=", 1)[1])}], "has_next": False}}
        if "/standings/" in url else _picks(1)))
    eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",))
    assert _overall(tmp_path)["n"] == 10


def test_without_a_manager_count_overall_is_skipped(ov):
    tmp_path, stub, _ = ov
    assert eo.snapshot_eo(_boot(), NOW, kinds=("overall",)) is False
    assert stub.urls == []


def test_overall_call_budget_is_hard_retries_included(ov):
    tmp_path, stub, monkeypatch = ov
    stub.fail = lambda url: urllib.error.HTTPError(url, 503, "down", {}, None) if "/picks/" in url and int(url.split("/entry/")[1].split("/")[0]) % 7 == 0 else None
    monkeypatch.setattr(eo, "MAX_CALLS_OVERALL", 300)
    monkeypatch.setattr(eo, "MIN_N_OVERALL", 1)
    eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",))
    assert len(stub.urls) == 300
    assert _overall(tmp_path)["n"] < 300 - 10


def test_overall_below_min_n_is_not_written(ov):
    tmp_path, stub, _ = ov
    # only 4 of the 10 pages' managers answer: n = 200 < MIN_N_OVERALL
    drawn = eo.draw_pages(12, TOTAL)[:4]
    stub.no_picks = lambda entry: entry // 1000 not in drawn
    assert eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",)) is False
    assert not (tmp_path / "eo" / "overall-gw12.json").exists()


def test_overall_at_min_n_is_written(ov):
    tmp_path, stub, _ = ov
    drawn = eo.draw_pages(12, TOTAL)[:5]
    stub.no_picks = lambda entry: entry // 1000 not in drawn
    assert eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",)) is True
    assert _overall(tmp_path)["n"] == 250 == eo.MIN_N_OVERALL


def test_overall_is_still_written_when_top1k_exists(ov):
    tmp_path, stub, _ = ov
    (tmp_path / "eo").mkdir()
    (tmp_path / "eo" / "top1k-gw12.json").write_text("{}")
    assert eo.snapshot_eo(_boot_overall(), NOW) is True
    assert (tmp_path / "eo" / "top1k-gw12.json").read_text() == "{}"
    assert _overall(tmp_path)["n"] == 500
    assert all(p > 20 for p in _std(stub))  # top 1k pages (1..20) were never read


def test_top1k_is_still_written_when_overall_exists(ov):
    tmp_path, stub, _ = ov
    (tmp_path / "eo").mkdir()
    (tmp_path / "eo" / "overall-gw12.json").write_text("{}")
    assert eo.snapshot_eo(_boot_overall(), NOW) is True
    assert (tmp_path / "eo" / "overall-gw12.json").read_text() == "{}"
    assert _saved(tmp_path)["n"] == 1000
    assert len(stub.urls) == 20 + 1000


def test_both_files_are_written_in_one_run_with_separate_budgets(ov):
    tmp_path, stub, _ = ov
    assert eo.snapshot_eo(_boot_overall(), NOW) is True
    assert _saved(tmp_path)["n"] == 1000 and _overall(tmp_path)["n"] == 500
    assert len(stub.urls) == 1020 + 510


def test_a_failing_top1k_does_not_stop_overall(ov):
    tmp_path, stub, _ = ov
    # top 1k's standings (pages 1-20) are refused; the deep sampled pages answer
    stub.fail = lambda url: (
        urllib.error.HTTPError(url, 503, "down", {}, None)
        if "/standings/" in url and int(url.rsplit("=", 1)[1]) <= 20 else None
    )
    assert eo.snapshot_eo(_boot_overall(), NOW) is True
    assert not (tmp_path / "eo" / "top1k-gw12.json").exists()
    assert _overall(tmp_path)["n"] == 500


def test_a_failing_overall_does_not_stop_top1k(ov):
    tmp_path, stub, _ = ov
    stub.fail = lambda url: (
        urllib.error.HTTPError(url, 503, "down", {}, None)
        if "/standings/" in url and int(url.rsplit("=", 1)[1]) > 20 else None
    )
    assert eo.snapshot_eo(_boot_overall(), NOW) is True
    assert _saved(tmp_path)["n"] == 1000
    assert not (tmp_path / "eo" / "overall-gw12.json").exists()


def test_overall_aborts_after_ten_failed_calls(ov, capsys):
    tmp_path, stub, _ = ov
    stub.fail = lambda url: urllib.error.HTTPError(url, 403, "no", {}, None) if "/picks/" in url else None
    assert eo.snapshot_eo(_boot_overall(), NOW, kinds=("overall",)) is False
    assert len([u for u in stub.urls if "/picks/" in u]) == eo.MAX_CONSECUTIVE_FAILURES
    assert not (tmp_path / "eo" / "overall-gw12.json").exists()
    assert "FPL keeps refusing" in capsys.readouterr().err


def test_prune_keeps_current_and_previous_for_both_kinds(ov):
    tmp_path, stub, _ = ov
    (tmp_path / "eo").mkdir()
    for kind in ("top1k", "overall"):
        for g in (9, 10, 11):
            (tmp_path / "eo" / f"{kind}-gw{g}.json").write_text("{}")
    eo.snapshot_eo(_boot_overall(), NOW)
    assert sorted(p.name for p in (tmp_path / "eo").iterdir()) == [
        "overall-gw11.json", "overall-gw12.json", "top1k-gw11.json", "top1k-gw12.json"]
