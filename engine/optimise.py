"""ILP-based squad optimiser (2026-09-05 transfer-scenarios plan). One
function, ``solve_squad``, drives every scenario family -- pinned-transfer-
count, Free Hit, and Wildcard -- via its arguments. Money is worked in
integer tenths of a million (e.g. £7.7m -> 77) inside the ILP to avoid float
infeasibility bugs; callers pass and receive plain float £m."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field

from engine.cbc import Model
from engine.config import (
    CLUB_LIMIT,
    FT_MAX_BANKED,
    HIT_COST,
    HIT_TIEBREAK_EPSILON,
    SQUAD_COMPOSITION,
    SQUAD_SIZE,
    TRANSFER_ADVICE_GWS,
    XI_FORMATION_BOUNDS,
    XI_SIZE,
)


def _to_tenths(value: float) -> int:
    return round(value * 10)


@dataclass
class ScenarioResult:
    """One solved scenario. ``xi_by_gw`` / ``captain_by_gw`` are keyed by
    gameweek offset within the horizon (0-indexed). ``points`` is the gross
    projected total (optimal XI/captain each week); ``net_points`` subtracts
    ``hit_cost``."""

    squad_ids: list[int]
    xi_by_gw: list[list[int]]
    captain_by_gw: list[int]
    points: float
    transfers_in: list[int]
    transfers_out: list[int]
    hit_cost: int
    net_points: float
    horizon_gws: int
    feasible: bool = True


def _infeasible(horizon_gws: int) -> ScenarioResult:
    return ScenarioResult(
        squad_ids=[],
        xi_by_gw=[[] for _ in range(horizon_gws)],
        captain_by_gw=[None] * horizon_gws,
        points=0.0,
        transfers_in=[],
        transfers_out=[],
        hit_cost=0,
        net_points=0.0,
        horizon_gws=horizon_gws,
        feasible=False,
    )


def with_held_rows(players: list[dict], held, cards: dict) -> list[dict]:
    """``players`` plus a zero-xP row for each held player who isn't in it.

    The pool drops players who have left (status u/n), but a manager can
    still hold one. Without a row the solver can neither keep him nor sell
    him properly: the sale wasn't counted as a transfer and his sell price
    wasn't credited. With a 0-xP row it does both like any other player.
    ``cards`` maps id -> a squad card with ``elementType``, ``team``,
    ``price`` and ``sellPrice``; ids without a usable card are skipped."""
    in_pool = {p["id"] for p in players}
    horizon = max((len(p.get("perGameweek") or []) for p in players), default=0)
    extra = []
    for pid in held:
        card = cards.get(pid)
        if pid in in_pool or not card or card.get("elementType") not in (1, 2, 3, 4) or card.get("team") is None:
            continue
        price = card.get("price") if card.get("price") is not None else card.get("sellPrice")
        sell = card.get("sellPrice") if card.get("sellPrice") is not None else price
        if price is None:
            continue
        extra.append(
            {
                **{k: card.get(k) for k in ("webName", "position", "availability")},
                "id": pid,
                "elementType": card["elementType"],
                "team": card["team"],
                "price": price,
                "sellPrice": sell,
                "perGameweek": [0.0] * horizon,
                "opponents": [[] for _ in range(horizon)],
            }
        )
    return players + extra if extra else players


# In any legal squad, at most this many clubs besides a given player's own are full (14 other players, 3 a club).
_MAX_FULL_CLUBS = (SQUAD_SIZE - 1) // CLUB_LIMIT


def without_dominated(
    players: list[dict],
    keep: set[int],
    banned: set[int],
    horizon_gws: int,
    max_buys: int | None = None,
    held: set[int] = frozenset(),
) -> list[dict]:
    """``players`` minus those who can't improve any squad, so the solver has far fewer to weigh.

    A buy is beaten by another buy in the same position who costs no more and projects at least as
    much in every week of the window. He is dropped only when such players come from so many clubs
    that one always fits in his place: some can already be in the squad (position count - 1) and
    some can be at clubs that are full. So the best total is exactly the same as without this.

    ``keep`` (held and pinned-in players) are never dropped, and, like ``banned`` ones, never count
    as the better player: swapping one in would change the number of transfers, or break a pin.

    With exactly ``max_buys`` transfers out of ``held``, far fewer better players are enough. At a
    club that the other ``max_buys - 1`` buys can't fill, a better player is only ever unavailable
    because he is one of those buys, so ``max_buys`` such players always leave one free."""
    if max_buys == 0:
        return [p for p in players if p["id"] in keep]
    held_at_club = Counter(p["team"] for p in players if p["id"] in held)
    rows: dict[int, list[tuple]] = {}
    for p in players:
        if p["id"] in keep or p["id"] in banned:
            continue
        per_gw = tuple(p["perGameweek"][:horizon_gws])
        # a better player always sorts first; the id settles exact ties, so two equals can't drop each other
        rows.setdefault(p["elementType"], []).append((-sum(per_gw), _to_tenths(p["price"]), p["id"], per_gw, p["team"]))
    dropped: set[int] = set()
    for elem_type, ranked in rows.items():
        ranked.sort(key=lambda r: r[:3])
        clubs_needed = SQUAD_COMPOSITION[elem_type] - 1 + _MAX_FULL_CLUBS + 1
        for i, (_, price, pid, per_gw, _team) in enumerate(ranked):
            clubs: set = set()
            always_room = 0
            for _, other_price, _, other_gw, other_team in ranked[:i]:
                has_room = max_buys is not None and held_at_club[other_team] + max_buys <= CLUB_LIMIT
                if other_price > price or (other_team in clubs and not has_room):
                    continue
                if all(a >= b for a, b in zip(other_gw, per_gw)):
                    clubs.add(other_team)
                    always_room += has_room
                    if len(clubs) == clubs_needed or always_room == max_buys:
                        dropped.add(pid)
                        break
    return [p for p in players if p["id"] not in dropped]


def solve_squad(
    players: list[dict],
    held: list[int] | set[int],
    bank: float,
    free_transfers: int,
    horizon_gws: int,
    *,
    max_transfers: int | None = None,
    unlimited: bool = False,
    force_in: list[int] | set[int] | None = None,
    force_out: list[int] | set[int] | None = None,
    retain_bias: float = 0.0,
) -> ScenarioResult:
    """Solve for the 15-man squad (plus per-gameweek XI and captain) that
    maximises projected points over ``horizon_gws`` gameweeks (the first
    ``horizon_gws`` entries of each player's ``perGameweek``), subject to
    squad-composition, club-limit, and budget constraints.

    ``held`` is the set of player ids currently owned. ``bank`` is spare
    cash in £m. ``free_transfers`` free transfers available this window.

    ``max_transfers``, if given, pins the exact number of players transferred
    out of ``held`` (used for the k=0..FT+1 pinned-count scenario family).
    ``unlimited=True`` drops the held-squad budget carry-over and the hit
    penalty entirely (Free Hit / Wildcard: full budget, no transfer cost).

    ``force_in``/``force_out`` pin a player permanently in/out of the 15
    (a manual "always keep" / "never keep" override) -- solved as a hard
    constraint, not a preference, so an infeasible combination (e.g.
    force_in exceeding budget or a club/position limit) returns
    ``feasible=False`` rather than silently ignoring the pin.

    ``retain_bias`` adds a tiny per-held-player bonus to the objective, far
    smaller than any real xP difference -- it only breaks ties among
    otherwise-equal solutions in favour of the status quo, so a bench spot
    with no bearing on the XI doesn't get swapped for an equally-worthless
    alternative. Off by default (0.0) since a caller solving a single,
    one-shot scenario has no "status quo" across calls to prefer; used by
    ``plan_transfers``, where a no-op churn between chained weekly calls
    would otherwise show up as a meaningless "transfer".
    """
    held_ids = set(held)
    by_id = {p["id"]: p for p in players}
    # A pin is a hard constraint: a force_in id with no pool row (sold,
    # left the club, filtered out) can't be satisfied, so say so rather than
    # solve as if the pin weren't there.
    if any(pid not in by_id for pid in force_in or []):
        return _infeasible(horizon_gws)
    # Each transfer is one sale and one buy, so a pinned count caps the buys -- but only when the
    # solver sees all 15 held players: a held one with no row is replaced without counting as a sale.
    full_squad = len(held_ids) == SQUAD_SIZE and all(pid in by_id for pid in held_ids)
    players = without_dominated(
        players,
        held_ids | set(force_in or []),
        set(force_out or []),
        horizon_gws,
        max_buys=max_transfers if full_squad and not unlimited and not force_in else None,
        held=held_ids,
    )
    model = Model()
    ids = [p["id"] for p in players]
    weeks = range(horizon_gws)
    x = {pid: model.var(f"x_{pid}") for pid in ids}
    start = {pid: [model.var(f"start_{pid}_{gw}") for gw in weeks] for pid in ids}
    cap = {pid: [model.var(f"cap_{pid}_{gw}") for gw in weeks] for pid in ids}

    for pid in force_in or []:
        model.add({x[pid]: 1}, "E", 1)
    for pid in force_out or []:
        if pid in x:
            model.add({x[pid]: 1}, "E", 0)

    # Squad size, composition, club limits.
    by_type = {t: [p["id"] for p in players if p["elementType"] == t] for t in SQUAD_COMPOSITION}
    model.add({x[pid]: 1 for pid in ids}, "E", SQUAD_SIZE)
    for elem_type, count in SQUAD_COMPOSITION.items():
        model.add({x[pid]: 1 for pid in by_type[elem_type]}, "E", count)
    for club in {p["team"] for p in players}:
        model.add({x[p["id"]]: 1 for p in players if p["team"] == club}, "L", CLUB_LIMIT)

    # Per-gameweek XI / formation / captain.
    for gw in weeks:
        for pid in ids:
            model.add({start[pid][gw]: 1, x[pid]: -1}, "L", 0)
            model.add({cap[pid][gw]: 1, start[pid][gw]: -1}, "L", 0)
        model.add({start[pid][gw]: 1 for pid in ids}, "E", XI_SIZE)
        model.add({cap[pid][gw]: 1 for pid in ids}, "E", 1)
        for elem_type, (lo, hi) in XI_FORMATION_BOUNDS.items():
            starters = {start[pid][gw]: 1 for pid in by_type[elem_type]}
            model.add(starters, "G", lo)
            model.add(starters, "L", hi)

    # Budget: buys of non-held players <= bank + sales of held players not kept. A held player's
    # coefficient is what keeping him gives up; the right-hand side is the cash from selling all of them.
    bank_tenths = _to_tenths(bank)
    price = {p["id"]: _to_tenths(p["price"]) for p in players}
    held_here = [pid for pid in held_ids if pid in by_id]
    if unlimited:
        model.add({x[pid]: price[pid] for pid in ids}, "L", bank_tenths)
    else:
        sell = {pid: _to_tenths(by_id[pid]["sellPrice"]) for pid in held_here}
        spend = {x[pid]: sell.get(pid, price[pid]) for pid in ids}
        model.add(spend, "L", bank_tenths + sum(sell.values()))

    # Hits: only for held players actually transferred out; skipped entirely
    # for unlimited (Free Hit / Wildcard) scenarios.
    hits = None
    if not unlimited:
        kept = {x[pid]: 1 for pid in held_here}
        if max_transfers is not None:
            model.add({v: -1 for v in kept}, "E", max_transfers - len(held_here))
        hits = model.var("hits", binary=False)
        model.add({hits: 1, **kept}, "G", len(held_here) - free_transfers)

    # Objective: sum of per-GW (starter xP + captain xP again), minus hits.
    for p in players:
        for gw in weeks:
            xp = p["perGameweek"][gw]
            model.objective[start[p["id"]][gw]] = xp
            model.objective[cap[p["id"]][gw]] = xp
    if hits is not None:
        model.objective[hits] = -HIT_COST - HIT_TIEBREAK_EPSILON
    if retain_bias:
        for pid in held_here:
            model.objective[x[pid]] = retain_bias

    chosen = model.solve(big=unlimited and horizon_gws > 1)
    if chosen is None:
        return _infeasible(horizon_gws)

    def picked(name: str) -> bool:
        return chosen.get(name, 0) > 0.5

    squad_ids = [pid for pid in ids if picked(x[pid])]
    xi_by_gw = [[pid for pid in ids if picked(start[pid][gw])] for gw in weeks]
    captain_by_gw = [next(pid for pid in ids if picked(cap[pid][gw])) for gw in weeks]
    gross_points = sum(
        by_id[pid]["perGameweek"][gw] for gw in range(horizon_gws) for pid in xi_by_gw[gw]
    ) + sum(by_id[captain_by_gw[gw]]["perGameweek"][gw] for gw in range(horizon_gws))
    hit_cost_value = round(chosen.get(hits, 0)) * HIT_COST if hits is not None else 0
    transfers_out = sorted(pid for pid in held_ids if pid not in set(squad_ids))
    transfers_in = sorted(pid for pid in squad_ids if pid not in held_ids)

    return ScenarioResult(
        squad_ids=sorted(squad_ids),
        xi_by_gw=xi_by_gw,
        captain_by_gw=captain_by_gw,
        points=round(gross_points, 2),
        transfers_in=transfers_in,
        transfers_out=transfers_out,
        hit_cost=hit_cost_value,
        net_points=round(gross_points - hit_cost_value, 2),
        horizon_gws=horizon_gws,
    )


@dataclass
class PlanWeek:
    """One week of a chained multi-week transfer plan -- see
    ``plan_transfers``. ``target_offset`` is 0-indexed from the plan's own
    first gameweek."""

    feasible: bool
    target_offset: int
    squad_ids: list[int] = field(default_factory=list)
    xi_ids: list[int] = field(default_factory=list)
    captain_id: int | None = None
    transfers_in: list[int] = field(default_factory=list)
    transfers_out: list[int] = field(default_factory=list)
    hit_cost: int = 0
    ft_before: int = 0
    ft_after: int = 0
    bank_after: float = 0.0


def plan_transfers(
    players: list[dict],
    held: list[int] | set[int],
    bank: float,
    free_transfers: int,
    weeks: int,
) -> list[PlanWeek]:
    """A week-by-week transfer plan: each week, ``solve_squad`` picks
    whatever number of transfers (0 or more, taking a hit if it pays off)
    is optimal over that week and the next ones, ``TRANSFER_ADVICE_GWS`` in
    all (fewer where the projections run out), given the free transfers
    banked so far; the resulting squad, bank and FT then roll forward into
    the next week. The sequence isn't jointly optimal -- it doesn't weigh
    "bank this week's transfer for a bigger swing next week" -- but it
    mirrors how a manager decides one gameweek at a time, and avoids the
    combinatorial blow-up of solving every week's window jointly.

    Approximation: a player's sell price after being bought *within* this
    plan is treated as their listed buy price (no profit-taking modelled
    for a same-plan flip); only players held before week 0 keep their real
    snapshot sell price throughout. Stops early (returning fewer than
    ``weeks`` entries, last one infeasible) if a week's window has no
    feasible squad at all -- doesn't happen in practice since holding the
    prior week's squad unchanged (0 transfers) is always feasible once the
    first week is, but guards against it rather than raising.
    """
    by_id = {p["id"]: p for p in players}
    current_held = set(held)
    current_bank = bank
    current_ft = free_transfers
    sell_price = {pid: by_id[pid]["sellPrice"] for pid in current_held if pid in by_id}
    plan: list[PlanWeek] = []
    projected_weeks = max((len(p.get("perGameweek") or []) for p in players), default=0)

    for offset in range(weeks):
        look = max(1, min(TRANSFER_ADVICE_GWS, projected_weeks - offset))
        week_sell_price: dict[int, float] = {}
        week_players = []
        for p in players:
            wp = dict(p)
            per_gw = p.get("perGameweek") or []
            wp["perGameweek"] = [per_gw[g] if g < len(per_gw) else 0.0 for g in range(offset, offset + look)]
            if p["id"] in current_held:
                wp["sellPrice"] = sell_price.get(p["id"], p.get("sellPrice", p["price"]))
            week_sell_price[p["id"]] = wp["sellPrice"]
            week_players.append(wp)

        result = solve_squad(
            week_players,
            held=current_held,
            bank=current_bank,
            free_transfers=current_ft,
            horizon_gws=look,
            retain_bias=1e-4,
        )
        if not result.feasible:
            plan.append(PlanWeek(feasible=False, target_offset=offset, ft_before=current_ft))
            break

        n_transfers = len(result.transfers_out)
        ft_after = min(FT_MAX_BANKED, max(0, current_ft - n_transfers) + 1)
        buys = sum(by_id[pid]["price"] for pid in result.transfers_in if pid in by_id)
        sales = sum(week_sell_price.get(pid, 0.0) for pid in result.transfers_out)
        current_bank = round(current_bank - buys + sales, 1)

        plan.append(
            PlanWeek(
                feasible=True,
                target_offset=offset,
                squad_ids=result.squad_ids,
                xi_ids=result.xi_by_gw[0] if result.xi_by_gw else [],
                captain_id=result.captain_by_gw[0] if result.captain_by_gw else None,
                transfers_in=result.transfers_in,
                transfers_out=result.transfers_out,
                hit_cost=result.hit_cost,
                ft_before=current_ft,
                ft_after=ft_after,
                bank_after=current_bank,
            )
        )

        for pid in result.transfers_in:
            sell_price[pid] = by_id[pid]["price"] if pid in by_id else current_bank
        for pid in result.transfers_out:
            sell_price.pop(pid, None)
        current_held = set(result.squad_ids)
        current_ft = ft_after

    return plan


def derive_free_transfers(
    history_current: list[dict], chips: list, target_gw: int
) -> tuple[int, str]:
    """Free transfers available at ``target_gw``'s deadline, replayed week by
    week the way FPL counts them:

    - the first gameweek the team played is unlimited (no FT used), and 1 FT
      arrives for the week after it;
    - each later week, transfers made spend the bank (a hit can't take it
      below 0), then 1 FT is added, capped at ``FT_MAX_BANKED``;
    - a Wildcard or Free Hit week spends nothing and adds nothing: the bank
      going in is the bank coming out (FPL's 2024/25+ rule).

    ``history_current`` is the ``current`` list from the entry-history
    snapshot (one row per gameweek with ``event`` and ``event_transfers``);
    a row without ``event`` is read as GW(index + 1). A week missing from the
    history counts as no transfers made. ``chips`` is that snapshot's
    ``chips`` list (``{"name", "event"}``).

    Not modelled: one-off top-ups FPL announces mid-season (2025/26 topped
    everyone up to 5 at GW16 for AFCON) -- they aren't in the history, so a
    season with one would undercount until this function learns its week.
    """
    from engine.config import FT_MAX_BANKED

    ft, ledger, first_gw = free_transfer_ledger(history_current, chips, target_gw)
    if not ledger:
        return 1, f"1 FT (first deadline after GW{first_gw}, the team's unlimited week)"
    spent = sum(min(row["used"], row["before"]) for row in ledger if row["chip"] is None)
    chip_weeks = [row["gameweek"] for row in ledger if row["chip"] is not None]
    parts = [
        f"replayed GW{first_gw + 1}-GW{target_gw - 1}: +1 FT a week, capped at {FT_MAX_BANKED}",
        f"{spent} spent",
    ]
    if chip_weeks:
        parts.append("chip weeks kept the bank (" + ", ".join(f"GW{g}" for g in chip_weeks) + ")")
    return ft, "; ".join(parts)


def free_transfer_ledger(
    history_current: list[dict], chips: list, target_gw: int
) -> tuple[int, list[dict], int]:
    """The week-by-week replay behind ``derive_free_transfers``.

    Returns ``(free_transfers_at_target, ledger, first_gw)``. Each ledger row
    is one gameweek after the team's unlimited first week, up to the one
    before ``target_gw``: ``{"gameweek", "before", "used", "chip", "after"}``
    -- the FTs held at that deadline, transfers made, the Wildcard / Free Hit
    played (or None), and the FTs carried to the next deadline."""
    used_by_gw: dict[int, int] = {}
    for idx, row in enumerate(history_current or []):
        gw = int(row.get("event") or idx + 1)
        used_by_gw[gw] = int(row.get("event_transfers") or 0)
    chip_by_gw = {
        int(c["event"]): c["name"]
        for c in chips or []
        if c.get("name") in ("wildcard", "freehit") and c.get("event") is not None
    }
    first_gw = min(used_by_gw) if used_by_gw else 1
    ft = 1  # arrives for first_gw + 1
    ledger: list[dict] = []
    for gw in range(first_gw + 1, target_gw):
        used = used_by_gw.get(gw, 0)
        chip = chip_by_gw.get(gw)
        before = ft
        if chip is None:
            ft = min(FT_MAX_BANKED, max(0, ft - used) + 1)
        # Wildcard / Free Hit: bank carried over untouched
        ledger.append({"gameweek": gw, "before": before, "used": used, "chip": chip, "after": ft})
    return ft, ledger, first_gw
