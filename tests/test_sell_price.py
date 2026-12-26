"""FPL selling prices (engine/sell_price.py)."""

from engine.sell_price import purchase_prices_tenths, selling_price_tenths, selling_prices, with_card_sell_prices


def test_selling_keeps_half_of_a_rise_rounded_down_and_all_of_a_fall():
    assert selling_price_tenths(50, 55) == 52  # Muharemović: 5.0 -> 5.5 sells for 5.2
    assert selling_price_tenths(55, 64) == 59  # Groß: 5.5 -> 6.4 sells for 5.9
    assert selling_price_tenths(155, 159) == 157  # Haaland
    assert selling_price_tenths(65, 66) == 65  # a 0.1 rise keeps nothing
    assert selling_price_tenths(70, 66) == 66  # a fall is taken in full
    assert selling_price_tenths(60, 60) == 60


def test_purchase_price_is_the_latest_buy_or_the_season_start_price():
    elements = {
        1: {"now_cost": 55, "cost_change_start": 5},  # held since GW1: bought at 5.0
        2: {"now_cost": 70, "cost_change_start": 5},  # bought GW9 for 6.6, sold, bought again for 6.8
        3: {"now_cost": 60, "cost_change_start": 0},
    }
    transfers = [
        {"element_in": 2, "element_in_cost": 66, "event": 9, "time": "2026-10-20T10:00:00Z"},
        {"element_in": 2, "element_in_cost": 68, "event": 12, "time": "2026-11-20T10:00:00Z"},
        {"element_in": 9, "element_in_cost": 45, "event": 3, "time": "2026-08-30T10:00:00Z"},
    ]
    assert purchase_prices_tenths([1, 2, 3, 4], transfers, elements) == {1: 50, 2: 68, 3: 60}


def test_selling_prices_in_pounds_and_no_history_means_no_override():
    elements = {1: {"now_cost": 55, "cost_change_start": 5}, 2: {"now_cost": 70, "cost_change_start": 5}}
    transfers = [{"element_in": 2, "element_in_cost": 65, "event": 9, "time": "2026-10-20T10:00:00Z"}]
    assert selling_prices([1, 2], transfers, elements) == {1: 5.2, 2: 6.7}
    assert selling_prices([1, 2], None, elements) == {}
    assert selling_prices([1, 2], [], elements) == {1: 5.2, 2: 6.7}  # an empty history: all held since GW1


def test_held_pool_rows_take_the_cards_sell_price_without_touching_the_shared_pool():
    pool = [{"id": 1, "sellPrice": 5.5}, {"id": 2, "sellPrice": 7.0}, {"id": 3, "sellPrice": 6.0}]
    out = with_card_sell_prices(pool, [1, 2], [{"id": 1, "sellPrice": 5.2}, {"id": 2, "sellPrice": None}])
    assert [p["sellPrice"] for p in out] == [5.2, 7.0, 6.0]
    assert pool[0]["sellPrice"] == 5.5  # the shared row is untouched
    assert out[1] is pool[1] and out[2] is pool[2]


def test_a_team_that_joined_late_only_gets_sell_prices_for_recorded_buys():
    elements = {1: {"now_cost": 55, "cost_change_start": 5}, 2: {"now_cost": 70, "cost_change_start": 5}}
    transfers = [{"element_in": 2, "element_in_cost": 65, "event": 9, "time": "2026-10-20T10:00:00Z"}]
    assert selling_prices([1, 2], transfers, elements, started_event=5) == {2: 6.7}


def test_a_card_can_never_raise_a_held_rows_price():
    pool = [{"id": 1, "sellPrice": 5.5}]
    assert with_card_sell_prices(pool, [1], [{"id": 1, "sellPrice": 15.5}])[0]["sellPrice"] == 5.5
