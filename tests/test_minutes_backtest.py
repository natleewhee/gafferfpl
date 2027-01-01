"""scripts/minutes_backtest.py: no leakage, and the OLD/NEW priors on a tiny example."""

import copy

from engine.live import match_minutes
from scripts.minutes_backtest import GameweekStore, fit, new_position_prior, old_position_prior, walk_forward
from scripts.minutes_model import MINUTES_SHRINKAGE_GAMES


def gw(minutes_by_id):
    return {"elements": [{"id": pid, "stats": {"minutes": m}} for pid, m in minutes_by_id.items()]}


def synthetic(n_gws=8):
    # 1 nailed DEF, 2 a filler DEF, 3 a rotation DEF
    return {g: gw({1: 90, 2: 0, 3: 90 if g % 2 else 0}) for g in range(1, n_gws + 1)}


ETYPE = {1: 2, 2: 2, 3: 2}


def test_fit_for_gw_g_reads_only_the_gws_before_it():
    store = GameweekStore(synthetic())
    _, _, fit_reads = walk_forward(store, ETYPE, {})
    assert sorted(fit_reads) == [6, 7, 8]
    for g, reads in fit_reads.items():
        assert reads == list(range(1, g))  # RECENT looks back up to ten


def test_changing_gw_g_and_later_does_not_change_the_prediction_for_g():
    base = synthetic()
    tampered = copy.deepcopy(base)
    for g in (6, 7, 8):
        tampered[g] = gw({1: 0, 2: 90, 3: 45})
    recs_a, _, _ = walk_forward(GameweekStore(base), ETYPE, {})
    recs_b, _, _ = walk_forward(GameweekStore(tampered), ETYPE, {})
    pred = lambda recs: {(r["gw"], r["id"]): (r["OLD"], r["NEW"]) for r in recs if r["gw"] == 6}
    assert pred(recs_a) == pred(recs_b)
    actual_b = {r["id"]: r["actual"] for r in recs_b if r["gw"] == 6}
    assert actual_b == {1: 0, 2: 90, 3: 45}  # the target's actuals are still read, after the fit


def test_old_prior_is_the_mean_of_all_rows_zeros_included():
    rows = [90, 90, 0, 0, 60]
    assert old_position_prior(rows, [90] * 5) == 48
    assert old_position_prior([], [90]) == 0


def test_new_prior_is_minutes_per_appearance_times_shrunk_rate():
    rows = [90, 90, 0, 0, 60]  # 3/5 appearances, 80 per appearance
    # nailed: (5 + 3*0.6) / 8 = 0.85 -> 68
    assert abs(new_position_prior(rows, [90] * 5) - 80 * 0.85) < 1e-9
    # filler: (0 + 3*0.6) / 8 = 0.225 -> 18
    assert abs(new_position_prior(rows, [0] * 5) - 80 * 0.225) < 1e-9


def test_fit_shrinks_towards_each_prior_and_personal_overrides_both():
    window = [gw({1: 90, 2: 0}) for _ in range(5)]
    preds = fit(window, {1: 2, 2: 2}, {})
    # rows: five 90s, five 0s -> OLD prior 45; NEW: 90 per app, rate (5+1.5)/8 for 1, 1.5/8 for 2
    k = MINUTES_SHRINKAGE_GAMES
    assert abs(preds[1]["OLD"] - (450 + k * 45) / 8) < 1e-9
    assert abs(preds[1]["NEW"] - (450 + k * 90 * 6.5 / 8) / 8) < 1e-9
    assert abs(preds[2]["NEW"] - (k * 90 * 1.5 / 8) / 8) < 1e-9
    with_personal = fit(window, {1: 2, 2: 2}, {1: 70.0})
    assert with_personal[1]["OLD"] == with_personal[1]["NEW"] == (450 + k * 70) / 8
    assert with_personal[1]["personal"] is True

    # NOW scales the personal prior by how often he features: player 2 has five blanks, was a
    # regular last season (start rate 0.9), and the position's rows are half appearances (0.5), so
    # his prior is 70 x (0 + 3 x 0.7) / 8 (anchor = midpoint of 0.9 and 0.5), not 70
    scaled = fit(window, {1: 2, 2: 2}, {2: (70.0, 0.9)})
    assert scaled[2]["NEW"] == (k * 70) / 8
    assert abs(scaled[2]["NOW"] - (k * 70 * (k * 0.7) / 8) / 8) < 1e-9


def test_blank_and_double_gameweek_players_are_excluded():
    from collections import Counter

    store = GameweekStore(synthetic(6))
    team = {1: 10, 2: 11, 3: 12}
    fixtures = {6: Counter({10: 1, 11: 2})}  # team 12 blanks, team 11 doubles
    recs, excluded, _ = walk_forward(store, ETYPE, {}, team, fixtures)
    assert [r["id"] for r in recs] == [1]
    assert excluded == {"teamHad2FixturesInGW": 1, "teamHad0FixturesInGW": 1}


def test_archive_rows_become_per_match_payloads_with_last_seasons_prior():
    from scripts.minutes_backtest_seasons import payloads, personal_from, summed

    rows = [{"element": "1", "GW": "3", "minutes": "90"}, {"element": "1", "GW": "3", "minutes": "60"},
            {"element": "9", "GW": "3", "minutes": "0"}]  # 9 isn't a player (assistant manager)
    gws = payloads(rows, {1})
    assert [match_minutes(e) for e in gws[3]["elements"]] == [[90, 60]]
    assert [match_minutes(e) for e in summed(gws)[3]["elements"]] == [[150]]
    now = [{"id": "1", "code": "77"}, {"id": "2", "code": "78"}]
    last = [{"id": "5", "code": "77", "minutes": "1710", "starts": "19"}, {"id": "6", "code": "78", "minutes": "0", "starts": "0"}]
    assert personal_from(now, last) == {1: (90.0, 0.5)}  # matched on code, not id


def test_a_double_gameweek_target_is_scored_per_match():
    gws = synthetic(6)
    gws[6]["elements"][0] = {"id": 1, "stats": {"minutes": 150},
                             "explain": [{"stats": [{"identifier": "minutes", "value": m}]} for m in (90, 60)]}
    recs, _, _ = walk_forward(GameweekStore(gws), ETYPE, {})
    assert next(r for r in recs if r["id"] == 1)["actual"] == 75
