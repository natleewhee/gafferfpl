"""The position prior for players with no prior-season data (scripts/minutes_model.py)."""

from scripts.minutes_model import (
    MINUTES_SHRINKAGE_GAMES,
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
