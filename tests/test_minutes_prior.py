"""The position prior for players with no prior-season data (scripts/minutes_model.py)."""

from scripts.minutes_model import MINUTES_SHRINKAGE_GAMES, position_prior_minutes, shrunk_appearance_rate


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
