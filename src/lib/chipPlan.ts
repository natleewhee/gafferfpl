import type { Forecast, FreeHitWeek, PlanWeek, Scenario } from "./snapshots";
import { chipLabel, chipState } from "./chips";

/* One plan for the chips you still hold, when they expire inside the forecast's window.
 *
 * Each chip's gain per gameweek: Bench Boost = your bench's projected points; Triple Captain = the
 * captain's projected points (the extra multiplier); Free Hit = a fresh one-week XI over your BEST
 * free-transfer plan for that week (scenarios.plan, net of any hit), not over keeping the 15 as is —
 * against making no transfers it overstates the chip (GW17: +7.0 vs +4.3); Wildcard = the rebuilt
 * squad over the next five gameweeks, again over your best free-transfer plan. Chips can't share a
 * gameweek, so the plan gives each its own week, maximising the total. Only chips whose window ends
 * within the forecast are planned: for a chip that runs past it, a better week may come later. */

export type ChipGain = { gameweek: number; gain: number; note?: string };
export type ChipAssignment = { chip: string; label: string; gameweek: number; gain: number; note?: string; expiresGw: number };

/** Free Hit points over the free-transfer plan's points for the same week. Weeks the plan doesn't
 * reach are dropped rather than measured another way (mixing the two baselines would flatter them);
 * with no plan at all, every week is measured over your current XI, and says so. */
export function freeHitGains(weeks: FreeHitWeek[], plan: PlanWeek[] | null | undefined): ChipGain[] {
  const byGw = new Map((plan ?? []).filter((p) => p.feasible).map((p) => [p.targetGw, p]));
  if (byGw.size === 0) return weeks.map((w) => ({ gameweek: w.gameweek, gain: w.gain, note: "over your current XI" }));
  return weeks.flatMap((w) => {
    const p = byGw.get(w.gameweek);
    return p ? [{ gameweek: w.gameweek, gain: w.freeHitPoints - (p.weekXp - p.hitCost), note: "over your best free-transfer plan" }] : [];
  });
}

/** The two chips that replace this week's transfers, so advice to play one comes before any swap. */
export const rebuildsSquad = (chip: string) => chip === "freehit" || chip === "wildcard";

const WILDCARD_GWS = 5;

/** A Wildcard's points over the free-transfer plan's for the same five gameweeks. The forecast solves the
 * rebuild for this deadline only, so each later week up to the expiry carries the same estimate: that
 * leaves the timing to the chips whose gain does depend on the week. Replayed at 8 deadlines in each of
 * 2023-24 to 2025-26 it was worth 19 real points (21 forecast), against 7 for a Triple Captain, so
 * leaving an expiring one out of the plan was the costliest omission on this card. */
export function wildcardGains(
  wildcard: Record<string, Scenario> | null | undefined,
  plan: PlanWeek[] | null | undefined,
  targetGw: number,
  expiresGw: number,
): ChipGain[] {
  const rebuild = wildcard?.[String(WILDCARD_GWS)];
  const weeks = (plan ?? []).filter((p) => p.feasible && p.targetGw < targetGw + WILDCARD_GWS);
  if (!rebuild || weeks.length < WILDCARD_GWS) return []; // no like-for-like comparison
  const gain = rebuild.netPoints - weeks.reduce((t, p) => t + p.weekXp - p.hitCost, 0);
  return Array.from({ length: expiresGw - targetGw + 1 }, (_, i) => ({
    gameweek: targetGw + i,
    gain,
    note: `over your best free-transfer plan, ${WILDCARD_GWS} GWs`,
  }));
}

/** Give each chip its own gameweek, maximising the summed gain (brute force: at most a few chips
 * over a few weeks). A chip with no positive week left is dropped rather than forced in. */
export function assignChips(chips: { chip: string; expiresGw: number; gains: ChipGain[] }[]): ChipAssignment[] {
  let best: ChipAssignment[] = [];
  let bestTotal = -Infinity;
  const walk = (i: number, used: Set<number>, acc: ChipAssignment[], total: number) => {
    if (i === chips.length) {
      if (total > bestTotal) {
        bestTotal = total;
        best = [...acc];
      }
      return;
    }
    const c = chips[i];
    for (const g of c.gains) {
      if (g.gameweek > c.expiresGw || used.has(g.gameweek) || g.gain <= 0) continue;
      used.add(g.gameweek);
      acc.push({ chip: c.chip, label: chipLabel(c.chip), gameweek: g.gameweek, gain: g.gain, note: g.note, expiresGw: c.expiresGw });
      walk(i + 1, used, acc, total + g.gain);
      acc.pop();
      used.delete(g.gameweek);
    }
    walk(i + 1, used, acc, total); // leave this chip out
  };
  walk(0, new Set(), [], 0);
  return best.sort((a, b) => a.gameweek - b.gameweek);
}

/** The plan for this forecast: chips that are open now and expire by the last forecast gameweek. */
export function chipPlan(
  forecast: Pick<Forecast, "chips" | "targetGameweek" | "upcoming" | "scenarios"> & { squadPlayers?: { id: number; webName: string }[] },
): ChipAssignment[] {
  const up = forecast.upcoming;
  if (!up.length || !forecast.chips) return [];
  const lastGw = up[up.length - 1].gameweek;
  const proj = (gw: (typeof up)[number], id: number | null | undefined) =>
    id == null ? 0 : (gw.players.find((p) => p.id === id)?.projectedPoints ?? 0);
  const candidates: { chip: string; expiresGw: number; gains: ChipGain[] }[] = [];
  for (const chip of ["wildcard", "freehit", "3xc", "bboost"]) {
    const s = chipState(forecast.chips, chip, forecast.targetGameweek);
    if (s.kind !== "open" || s.expiresGw > lastGw) continue;
    const gains: ChipGain[] =
      chip === "wildcard"
        ? wildcardGains(forecast.scenarios?.wildcard, forecast.scenarios?.plan, forecast.targetGameweek, s.expiresGw)
        : chip === "freehit"
          ? freeHitGains(forecast.scenarios?.freeHitWeeks ?? [], forecast.scenarios?.plan)
          : chip === "3xc"
            ? up.map((gw) => {
                const name = forecast.squadPlayers?.find((p) => p.id === gw.captainId)?.webName;
                return { gameweek: gw.gameweek, gain: proj(gw, gw.captainId), note: name ? `captain ${name}` : undefined };
              })
            : up.map((gw) => ({ gameweek: gw.gameweek, gain: gw.bench.reduce((t, id) => t + proj(gw, id), 0), note: "bench points" }));
    if (gains.length) candidates.push({ chip, expiresGw: s.expiresGw, gains });
  }
  return assignChips(candidates);
}

/** "Free Hit GW18 (+4.3) · Triple Captain GW19 (+8.3, captain Haaland)" */
export function chipPlanText(plan: ChipAssignment[]): string {
  return plan
    .map((a) => `${a.label} GW${a.gameweek} (+${a.gain.toFixed(1)}${a.chip === "wildcard" ? ` over ${WILDCARD_GWS} GWs` : a.note && a.chip !== "freehit" ? `, ${a.note}` : ""})`)
    .join(" · ");
}
