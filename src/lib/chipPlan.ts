import type { Forecast, FreeHitWeek, PlanWeek, Scenario } from "./snapshots";
import { chipLabel, chipState } from "./chips";

/* One plan for the chips you still hold: one week each when they expire inside the forecast's window,
 * and only a standout week (a blank or double, usually) when they run past it.
 *
 * Each chip's gain per gameweek: Bench Boost = your bench's projected points; Triple Captain = the
 * captain's projected points (the extra multiplier); Free Hit = a fresh one-week XI over your current
 * XI that week; Wildcard = the rebuilt squad over the next five gameweeks, over your best free-transfer
 * plan. Chips can't share a gameweek, so the plan gives each its own week, maximising the total. */

export type ChipGain = { gameweek: number; gain: number; note?: string; /** how many gameweeks the gain is spread over, when not one */ gws?: number };
export type ChipAssignment = { chip: string; label: string; gameweek: number; gain: number; note?: string; gws?: number; expiresGw: number };

/** Free Hit points over your current XI's for each week. It was measured over the free-transfer plan, which
 * charges a hit taken for later weeks to this one and trades its way round a blank before it comes, so
 * "this week" nearly always won. Replayed at every expiry week of GW24-38 in 2023-24 to 2025-26, picking the
 * week this way made 19 real points a Free Hit against 12 that way, and more in each season. Against making
 * your transfers the number is on the high side, so it is always labelled. */
export function freeHitGains(weeks: FreeHitWeek[]): ChipGain[] {
  return weeks.map((w) => ({ gameweek: w.gameweek, gain: w.gain, note: "over your current XI" }));
}

/** The two chips that replace this week's transfers, so advice to play one comes before any swap. */
export const rebuildsSquad = (chip: string) => chip === "freehit" || chip === "wildcard";

const WILDCARD_GWS = 5;
const LAST_GW = 38;

/** How far above the typical (median) forecast week a week's gain must be before a chip that runs past
 * the forecast is worth spending on it. Replayed over GW20-38 of 2023-24 to 2025-26 (48 squads), playing
 * all three chips only on such weeks made 49 real points against 38 for playing each in the best week in
 * sight; with three weeks' notice of a double instead of five, 41 against 25. In ordinary weeks the best
 * is rarely more than 1 point over the median, so nearby margins score about the same. */
export const STANDOUT_MARGIN: Record<string, number> = { "3xc": 2, bboost: 2, freehit: 8 };

export function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** The weeks worth spending a chip on before its last weeks are in sight. A Wildcard has none: its gain
 * barely moved with the week in the same replay, so there is no better week to point to. */
export function standoutGains(chip: string, gains: ChipGain[]): ChipGain[] {
  const margin = STANDOUT_MARGIN[chip];
  if (margin == null || gains.length < 2) return [];
  const bar = median(gains.map((g) => g.gain)) + margin;
  return gains.filter((g) => g.gain >= bar);
}

/** A Wildcard's points over the free-transfer plan's for the same five gameweeks. The forecast solves the
 * rebuild for this deadline only, so each later week up to the expiry carries the same estimate: that
 * leaves the timing to the chips whose gain does depend on the week. Near the end of the season fewer than
 * five gameweeks are left, and a later week keeps only its share of the estimate. Replayed at 8 deadlines in each of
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
  const weeksLeft = (gw: number) => Math.min(WILDCARD_GWS, LAST_GW - gw + 1);
  return Array.from({ length: expiresGw - targetGw + 1 }, (_, i) => {
    const gws = weeksLeft(targetGw + i);
    return {
      gameweek: targetGw + i,
      gain: (gain * gws) / weeksLeft(targetGw),
      note: `over your best free-transfer plan, ${gws} GW${gws === 1 ? "" : "s"}`,
      gws,
    };
  });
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
      acc.push({ chip: c.chip, label: chipLabel(c.chip), gameweek: g.gameweek, gain: g.gain, note: g.note, gws: g.gws, expiresGw: c.expiresGw });
      walk(i + 1, used, acc, total + g.gain);
      acc.pop();
      used.delete(g.gameweek);
    }
    walk(i + 1, used, acc, total); // leave this chip out
  };
  walk(0, new Set(), [], 0);
  return best.sort((a, b) => a.gameweek - b.gameweek);
}

/** The plan for this forecast, from the chips that are open now. One that expires by the last forecast
 * gameweek gets its best week; one that runs past it is planned only on a standout week, else held. */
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
    if (s.kind !== "open" || (chip === "wildcard" && s.expiresGw > lastGw)) continue;
    const all: ChipGain[] =
      chip === "wildcard"
        ? wildcardGains(forecast.scenarios?.wildcard, forecast.scenarios?.plan, forecast.targetGameweek, s.expiresGw)
        : chip === "freehit"
          ? freeHitGains(forecast.scenarios?.freeHitWeeks ?? [])
          : chip === "3xc"
            ? up.map((gw) => {
                const name = forecast.squadPlayers?.find((p) => p.id === gw.captainId)?.webName;
                return { gameweek: gw.gameweek, gain: proj(gw, gw.captainId), note: name ? `captain ${name}` : undefined };
              })
            : up.map((gw) => ({ gameweek: gw.gameweek, gain: gw.bench.reduce((t, id) => t + proj(gw, id), 0), note: "bench points" }));
    // each chip's own weeks: a Free Hit is priced further ahead than the rest
    const seesExpiry = s.expiresGw <= (all.at(-1)?.gameweek ?? lastGw);
    const gains = seesExpiry ? all : standoutGains(chip, all);
    if (gains.length) candidates.push({ chip, expiresGw: s.expiresGw, gains });
  }
  return assignChips(candidates);
}

/** "Free Hit GW18 (+4.3) · Triple Captain GW19 (+8.3, captain Haaland)" */
export function chipPlanText(plan: ChipAssignment[]): string {
  return plan
    .map((a) => `${a.label} GW${a.gameweek} (+${a.gain.toFixed(1)}${a.gws ? ` over ${a.gws} GW${a.gws === 1 ? "" : "s"}` : a.note && a.chip !== "freehit" ? `, ${a.note}` : ""})`)
    .join(" · ");
}
