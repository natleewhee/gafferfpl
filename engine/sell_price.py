"""FPL selling prices for a held squad (consensus fix: the forecast used today's price as the sell
price, overstating the budget by £1.0m+ on players held since GW1 alone).

FPL's rule: a player bought at P and now priced N sells for N if N <= P, otherwise for
P + floor((N - P) / 2) in £0.1m steps -- you keep half of any rise, rounded down.

The purchase price comes from the manager's public transfer history (``/api/entry/{id}/transfers/``:
``element_in``, ``element_in_cost``): the latest transfer that brought the player in. A player with no
such transfer has been held since the season's first squad, so he was bought at the season start price,
``now_cost - cost_change_start``. All prices here are in tenths (FPL's units)."""

from __future__ import annotations


def selling_price_tenths(purchase: int, now: int) -> int:
    if now <= purchase:
        return now
    return purchase + (now - purchase) // 2


def purchase_prices_tenths(
    squad_ids: list[int], transfers: list[dict], elements_by_id: dict[int, dict], started_event: int = 1
) -> dict[int, int]:
    """Purchase price (tenths) for each held player whose price can be worked out.

    ``transfers`` is FPL's list for the entry (any order); for a player bought, sold and bought again,
    only the latest buy counts. Players missing from ``elements_by_id`` are left out. A team that
    joined after GW1 (``started_event`` > 1) picked its first squad at that week's prices, which the
    transfer list doesn't record: those players are left out too (the caller falls back to today's)."""
    latest_in: dict[int, tuple[str, int, int]] = {}
    for t in transfers or []:
        pid, cost = t.get("element_in"), t.get("element_in_cost")
        if pid is None or cost is None:
            continue
        key = (str(t.get("time") or ""), int(t.get("event") or 0))
        prev = latest_in.get(pid)
        if prev is None or key > (prev[0], prev[1]):
            latest_in[pid] = (key[0], key[1], int(cost))
    out: dict[int, int] = {}
    for pid in squad_ids:
        if pid in latest_in:
            out[pid] = latest_in[pid][2]
            continue
        el = elements_by_id.get(pid)
        if started_event > 1 or not el or el.get("now_cost") is None:
            continue
        out[pid] = int(el["now_cost"]) - int(el.get("cost_change_start") or 0)
    return out


def selling_prices(
    squad_ids: list[int], transfers: list[dict] | None, elements_by_id: dict[int, dict], started_event: int = 1
) -> dict[int, float]:
    """Selling price (£m) for each held player; empty when there is no transfer history to read
    (callers then fall back to today's price and say so)."""
    if transfers is None:
        return {}
    bought = purchase_prices_tenths(squad_ids, transfers, elements_by_id, started_event)
    out: dict[int, float] = {}
    for pid, purchase in bought.items():
        now = elements_by_id.get(pid, {}).get("now_cost")
        if now is None:
            continue
        out[pid] = selling_price_tenths(purchase, int(now)) / 10
    return out


def with_card_sell_prices(pool: list[dict], squad_ids: list[int], cards: list[dict] | None) -> list[dict]:
    """The pool with each held player's ``sellPrice`` taken from his squad card (FPL's selling price
    when the transfer history is known): the solver budgets held players at that price. Only lowers
    the pool's price, never raises it. Returns new row dicts for changed players only, so a shared
    pool is never mutated."""
    card_sell = {c["id"]: c.get("sellPrice") for c in cards or [] if c.get("sellPrice") is not None}
    held = set(squad_ids)
    out = []
    for p in pool:
        sell = card_sell.get(p["id"]) if p["id"] in held else None
        # only ever lowers: a selling price is never above today's, so a card (or a guest's request)
        # can't add budget the pool's own price doesn't back
        out.append({**p, "sellPrice": sell} if sell is not None and sell < p["sellPrice"] else p)
    return out
