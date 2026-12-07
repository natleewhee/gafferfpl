/* "Vs the field": how much each player matters to you compared with a group of managers (the top
 * 1k, everyone, or a mini-league), and what each scoring event is worth against that group.
 * Pure maths over the live payload and a group's effective ownership (EO); no React.
 *
 * A multiplier is how many times a player's points count for a manager: 0 (benched or not owned),
 * 1 (in the XI), 2 (captain), 3 (triple captain). EO is the group's average multiplier, in per cent
 * (0 to 300). So:
 *   importance(player) = myMultiplier × 100 − EO          (positive: an edge; negative: a threat)
 *   group live points  = Σ EO/100 × live points           (before the average hit)
 *   impact of an event = event points × (myMultiplier − EO/100)
 * and, because every point a player scores is some event, Σ impact over all events equals my live
 * points minus the group's live points (both before hits). */

import type { BreakdownItem, LiveElement, TrackerView } from "@/lib/liveBlend";
import { statLabel } from "@/lib/liveLabels";

/** Element id -> how many times his points count for me. Every one of my 15 is listed (0 on the bench). */
export type Multipliers = Record<number, number>;

type EoMap = Record<string, number>;

/** My multipliers from the tracker's lineup (after autosubs, or all 15 on Bench Boost). The armband
 * counts double, or triple on Triple Captain; `view.armbandId` already hands it to the vice when the
 * captain did not play. */
export function myMultipliers(view: Pick<TrackerView, "rows" | "armbandId">, chip?: string | null): Multipliers {
  const armband = chip === "3xc" ? 3 : 2;
  const out: Multipliers = {};
  for (const r of view.rows) out[r.id] = r.inLineup ? (r.id === view.armbandId ? armband : 1) : 0;
  return out;
}

export const importanceOf = (mult: number, eo: number): number => mult * 100 - eo;

const eoOf = (eo: EoMap, id: number): number => {
  const v = eo[String(id)];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
};

export type PlayerImportance = { id: number; mult: number; eo: number; importance: number };

/** Importance for each of my 15 and every player the group holds (EO above 0). */
export function playerImportances(mult: Multipliers, eo: EoMap): PlayerImportance[] {
  const ids = new Set<number>(Object.keys(mult).map(Number));
  for (const k of Object.keys(eo)) {
    const id = Number(k);
    if (Number.isFinite(id) && eoOf(eo, id) > 0) ids.add(id);
  }
  return [...ids].map((id) => {
    const m = mult[id] ?? 0;
    const e = eoOf(eo, id);
    return { id, mult: m, eo: e, importance: importanceOf(m, e) };
  });
}

/** My biggest edges (most positive importance, first) and the biggest threats: players the group
 * holds that are not in my XI (most negative, first). Ties break on id so the order is stable. */
export function edgesAndThreats(
  list: PlayerImportance[],
  limit = Infinity,
): { edges: PlayerImportance[]; threats: PlayerImportance[] } {
  const byId = (a: PlayerImportance, b: PlayerImportance) => a.id - b.id;
  const edges = list.filter((p) => p.importance > 0).sort((a, b) => b.importance - a.importance || byId(a, b));
  const threats = list
    .filter((p) => p.mult === 0 && p.importance < 0)
    .sort((a, b) => a.importance - b.importance || byId(a, b));
  return { edges: edges.slice(0, limit), threats: threats.slice(0, limit) };
}

type LiveMap = Record<number, Pick<LiveElement, "points"> | undefined>;

/** My live points before any hit: Σ multiplier × points. */
export function myLivePoints(mult: Multipliers, live: LiveMap): number {
  let sum = 0;
  for (const [k, m] of Object.entries(mult)) sum += m * (live[Number(k)]?.points ?? 0);
  return sum;
}

/** The group's live points before its average hit: Σ EO/100 × points. */
export function groupLivePoints(eo: EoMap, live: LiveMap): number {
  let sum = 0;
  for (const [k, e] of Object.entries(eo)) sum += (e / 100) * (live[Number(k)]?.points ?? 0);
  return sum;
}

/** The group's live average, net of the hit its managers paid on average. */
export function groupLiveAverage(eo: EoMap, live: LiveMap, avgHit = 0): number {
  return groupLivePoints(eo, live) - avgHit;
}

/** What one scoring event is worth against the group: its points × (my multiplier − EO/100). */
export const eventImpact = (points: number, mult: number, eo: number): number => points * (mult - eo / 100);

export type LedgerEntry = {
  playerId: number;
  /** FPL's scoring category ("goals_scored"), or "other" for points the breakdown does not explain. */
  identifier: string;
  /** "Goals", "Assists ×2", "Bonus" ... */
  label: string;
  /** The category's count (2 goals), and its raw points before any multiplier. */
  value: number;
  points: number;
  impact: number;
};

function countLabel(item: BreakdownItem): string {
  const base = statLabel(item.identifier);
  // minutes and saves are running totals, not "×n" events
  return item.value > 1 && item.identifier !== "minutes" ? `${base} ×${item.value}` : base;
}

/** Every scoring event of every player as {player, label, points, impact}, from FPL's cumulative
 * per-player breakdown. Points a breakdown does not account for (FPL can total more than it lists)
 * become an "Other" entry, so the entries always add up to each player's points and the invariant
 * holds exactly. Players with no points and no events are skipped. */
export function impactLedger(args: { mult: Multipliers; eo: EoMap; live: Record<number, LiveElement | undefined> }): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  for (const [k, el] of Object.entries(args.live)) {
    if (!el) continue;
    const id = Number(k);
    const m = args.mult[id] ?? 0;
    const e = eoOf(args.eo, id);
    let listed = 0;
    for (const item of el.breakdown) {
      listed += item.points;
      if (item.points === 0) continue;
      out.push({ playerId: id, identifier: item.identifier, label: countLabel(item), value: item.value, points: item.points, impact: eventImpact(item.points, m, e) });
    }
    const rest = el.points - listed;
    if (rest !== 0) out.push({ playerId: id, identifier: "other", label: "Other", value: 1, points: rest, impact: eventImpact(rest, m, e) });
  }
  return out;
}

export const sumImpact = (entries: LedgerEntry[]): number => entries.reduce((s, x) => s + x.impact, 0);
