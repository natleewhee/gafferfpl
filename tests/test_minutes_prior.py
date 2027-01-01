"""The position prior for players with no prior-season data (scripts/minutes_model.py)."""

import json

import scripts.minutes_model as mm
from engine.live import match_minutes
from engine.minutes import average_profile, recent_profile
from scripts.minutes_model import (
    MINUTES_SHRINKAGE_GAMES,
    PRIOR_APPEARANCE_WEIGHT,
    available_matches,
    minutes_per_appearance,
    personal_prior_minutes,
    personal_start_rate,
    position_prior_minutes,
    shrunk_appearance_rate,
)


def shrunk(minutes, prior):
    return (sum(minutes) + MINUTES_SHRINKAGE_GAMES * prior) / (len(minutes) + MINUTES_SHRINKAGE_GAMES)


def test_a_nailed_newcomer_is_not_pulled_down_by_squad_fillers():
    # the position's rows: half are fillers on 0 minutes, the rest play ~80 when they appear
    rows = [0] * 50 + [90] * 30 + [60] * 10 + [30] * 10
    appearances = [m for m in rows if m > 0]
    old_prior = sum(rows) / len(rows)  # 36.0: what every newcomer used to shrink towards
    prior = position_prior_minutes(appearances, 1.0)
    assert prior == 72
    five_nineties = [90] * 5
    assert shrunk(five_nineties, old_prior) < 70  # the bug: a nailed starter shown on ~69
    assert shrunk(five_nineties, prior) > 83


def test_a_filler_who_never_plays_stays_near_zero():
    assert position_prior_minutes([90, 80, 70], 0.0) == 0.0
    assert shrunk([0] * 5, position_prior_minutes([90, 80, 70], 0.0)) == 0.0


def test_a_rotation_player_shrinks_towards_his_own_rate():
    prior = position_prior_minutes([90] * 10, 0.6)
    assert abs(prior - 54) < 1e-9


def test_no_appearances_at_the_position_gives_zero():
    assert position_prior_minutes([], 1.0) == 0.0


def test_five_blanks_shrink_towards_the_position_rate_not_to_zero():
    # back from injury or yet to debut: some minutes still expected, far fewer than a starter
    rate = shrunk_appearance_rate(0, 5, 0.5)
    assert abs(rate - 1.5 / 8) < 1e-9
    prior = position_prior_minutes([80] * 10, rate)
    assert 0 < shrunk([0] * 5, prior) < 10


def test_end_to_end_a_nailed_newcomer_beats_the_old_prior():
    rows = [0] * 50 + [90] * 30 + [60] * 10 + [30] * 10
    apps = [m for m in rows if m > 0]
    rate = shrunk_appearance_rate(5, 5, len(apps) / len(rows))
    assert shrunk([90] * 5, position_prior_minutes(apps, rate)) > shrunk([90] * 5, sum(rows) / len(rows)) + 5


# --- the personal prior (a player who was in the league last season) -------------------------


def test_an_injured_regular_is_not_predicted_to_play_on_last_seasons_minutes():
    # 85 minutes a start last season, anchor 0.89 (main passes the midpoint of his start rate
    # and the position's appearance rate), but five blanks now: the old prior was 85
    # whatever happened; now it is 85 x the shrunk appearance rate (3 x 0.89 / 8 ~ 0.34)
    rate = 34 / 38
    prior = personal_prior_minutes(85.0, appearances=0, games=5, anchor_rate=rate)
    k = MINUTES_SHRINKAGE_GAMES
    assert abs(prior - 85 * (k * rate) / (5 + k)) < 1e-9
    assert prior < 30


def test_a_nailed_regular_keeps_most_of_his_prior():
    # five in five, 34 starts last season: 88 x (5 + 3 x 0.89) / 8 ~ 84.5
    prior = personal_prior_minutes(88.0, appearances=5, games=5, anchor_rate=34 / 38)
    assert abs(prior - 88 * (5 + 3 * 34 / 38) / 8) < 1e-9
    assert prior > 80


def test_minutes_per_start_is_capped_at_one_match():
    # a sub with 4 starts and 600 minutes reads 150 a start: no match is longer than 90
    assert personal_prior_minutes(150.0, appearances=5, games=5, anchor_rate=1.0) == 90.0


def test_start_rate_comes_from_last_seasons_starts():
    resolved = {"7": {"bySeason": {"2025-26": 107}}}
    stats = {107: {"minutes": 1800, "points": 80, "starts": 19}}
    assert personal_start_rate(7, resolved, stats) == 0.5
    assert personal_start_rate(8, resolved, stats) is None


# --- minutes per appearance, and double/blank gameweeks ----------------------------------------


def live(minutes, matches=None):
    el = {"id": 1, "stats": {"minutes": minutes}}
    if matches is not None:
        el["explain"] = [{"fixture": i, "stats": [{"identifier": "minutes", "value": m}]} for i, m in enumerate(matches)]
    return el


def test_an_impact_subs_cameos_pull_his_minutes_per_appearance_down():
    k = PRIOR_APPEARANCE_WEIGHT
    assert minutes_per_appearance(90, [20] * 5) == (100 + k * 90) / (5 + k)
    # games he missed say nothing about how long he plays when he features
    assert minutes_per_appearance(90, [20, 0, 0, 0, 0]) == (20 + k * 90) / (1 + k)


def test_no_appearances_leaves_the_prior_and_the_prior_is_capped_at_one_match():
    assert minutes_per_appearance(80, [0] * 5) == 80
    assert minutes_per_appearance(250, []) == 90


def test_a_double_gameweek_is_two_matches():
    assert match_minutes(live(180, [90, 90])) == [90, 90]
    assert match_minutes(live(90, [90, 0])) == [90, 0]  # rested for the second


def test_a_blank_gameweek_has_no_matches():
    assert match_minutes(live(0, [])) == []
    assert match_minutes(live(0, [0])) == [0]  # had a match, didn't play


def test_missing_or_inconsistent_match_detail_falls_back_to_the_total():
    assert match_minutes(live(70)) == [70]
    assert match_minutes(live(70, [])) == [70]


def test_main_counts_matches_not_gameweeks(tmp_path, monkeypatch):
    monkeypatch.setattr(mm, "DATA_DIR", tmp_path)
    (tmp_path / "bootstrap-static").mkdir()
    (tmp_path / "event-live").mkdir()
    players = [{"id": i, "element_type": 2} for i in (1, 2, 3)]
    (tmp_path / "bootstrap-static" / "2026-01-01.json").write_text(json.dumps({"elements": players}))
    for g in range(1, 6):
        double = g == 5
        rows = [(1, [90, 90] if double else [90]), (2, [] if double else [90]), (3, [])]
        els = [{**live(sum(m), m), "id": i} for i, m in rows]
        for el in els:
            el["stats"]["total_points"] = 2 * len(el["explain"])
        (tmp_path / "event-live" / f"gw{g}.json").write_text(json.dumps({"elements": els}))
    assert mm.main() == 0
    out = json.loads((tmp_path / "minutes-model" / "2026-01-01.json").read_text())["predictions"]
    assert out["1"]["gamesObserved"] == 6 and out["1"]["pStart"] > 0.99
    assert out["1"]["expectedMinutes"] <= 90
    assert out["1"]["per90Points"] == 2.0  # 12 points in 540 minutes
    assert out["2"]["gamesObserved"] == 4 and out["2"]["pStart"] > 0.99  # the blank isn't a benching
    assert "3" in out and out["3"]["pStart"] < 0.3  # no matches at all: still listed, not on the default


# --- recent matches count most, and injury absences do not count -------------------------------


def test_the_newest_matches_count_most():
    prior = average_profile([90, 0])
    lost_his_place = recent_profile([90] * 7 + [0] * 3, prior)
    won_his_place = recent_profile([0] * 7 + [90] * 3, prior)
    even = 0.5 * (lost_his_place["pStart"] + won_his_place["pStart"])
    assert won_his_place["pStart"] > 0.5 > lost_his_place["pStart"]
    assert abs(even - 0.5) < 1e-9


def test_a_perfect_run_is_not_a_certain_start():
    profile = recent_profile([90] * 10, average_profile([90, 0, 0]))
    assert 0.9 < profile["pStart"] < 1
    assert profile["pStart"] + profile["pCameo"] <= 1


def gameweek(minutes_by_id):
    return {"elements": [{"id": pid, "stats": {"minutes": m}} for pid, m in minutes_by_id.items()]}


def test_matches_missed_injured_are_left_out_once_he_is_fit():
    history = {1: gameweek({1: 90, 2: 90, 3: 0}), 2: gameweek({1: 0, 2: 0, 3: 0}), 3: gameweek({1: 0, 2: 0, 3: 0})}
    ruled_out = {1: {3}, 2: {1, 3}, 3: {1, 3}}.__getitem__
    matches = available_matches(history, set(), ruled_out)
    assert matches == {1: [90], 2: [90, 0, 0], 3: [0, 0, 0]}  # 2 was dropped; 3 has nothing else to go on
    # still injured or doubtful: a listed return often slips, so the blanks keep counting
    assert available_matches(history, {1}, ruled_out)[1] == [90, 0, 0]


def test_ruled_out_reads_the_forecast_frozen_before_the_deadline(tmp_path, monkeypatch):
    monkeypatch.setattr(mm, "DATA_DIR", tmp_path)
    (tmp_path / "forecast").mkdir()
    pool = [{"id": i, "availability": a} for i, a in enumerate([
        {"status": "i", "chance": 0}, {"status": "s", "chance": None}, {"status": "d", "chance": 25},
        {"status": "a", "chance": None}, {"status": "u", "chance": 0}])]
    (tmp_path / "forecast" / "gw7.json").write_text(json.dumps({"pool": pool}))
    assert mm.ruled_out_ids(7) == {0, 1}
    assert mm.ruled_out_ids(8) == set()
