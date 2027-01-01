/* Your armband vs the model's: each week the model's captain is the highest projection in YOUR
 * starting XI, from its forecast frozen before that deadline (data/predictions). Both armbands follow
 * FPL's rule that the vice takes over when the captain doesn't play (the model's vice is its second
 * pick). Points are what the armband added: (captain's points) × (multiplier − 1). */

import type { LineupVsModel } from "./lineupVsModel";

export type ArmbandPick = { id: number; name: string; points: number };
export type ArmbandWeek = { gameweek: number; mine: ArmbandPick | null; model: ArmbandPick | null; multiplier: number };

export type ArmbandVsModel = {
  weeks: (ArmbandWeek & { agreed: boolean; delta: number })[];
  agreed: number;
  differed: number;
  /** extra armband points you got over the model's pick, summed over the weeks you differed */
  net: number;
  wonDiffs: number;
  lostDiffs: number;
  /** your starting XI vs the model's over the same weeks (lineupVsModel); set by the loader */
  lineup?: LineupVsModel | null;
};

export function armbandVsModel(input: ArmbandWeek[]): ArmbandVsModel | null {
  const weeks = input
    .filter((w) => w.mine && w.model)
    .sort((a, b) => a.gameweek - b.gameweek)
    .map((w) => {
      const agreed = w.mine!.id === w.model!.id;
      return { ...w, agreed, delta: agreed ? 0 : (w.mine!.points - w.model!.points) * (w.multiplier - 1) };
    });
  if (weeks.length === 0) return null;
  const diffs = weeks.filter((w) => !w.agreed);
  return {
    weeks,
    agreed: weeks.length - diffs.length,
    differed: diffs.length,
    net: diffs.reduce((s, w) => s + w.delta, 0),
    wonDiffs: diffs.filter((w) => w.delta > 0).length,
    lostDiffs: diffs.filter((w) => w.delta < 0).length,
  };
}

type Pick = { element: number; position: number; multiplier: number; is_captain: boolean; is_vice_captain: boolean };
type LiveEl = { id: number; stats: { minutes?: number; total_points?: number } };

/** One week from the raw files: the picks, the frozen model projections and the live stats. */
export function armbandWeek(
  gameweek: number,
  picks: Pick[],
  model: Record<string, number | null>,
  live: LiveEl[],
  nameOf: (id: number) => string,
): ArmbandWeek {
  const stats = new Map(live.map((e) => [e.id, e.stats]));
  const xi = picks.filter((p) => p.position <= 11);
  const played = (id: number) => (stats.get(id)?.minutes ?? 0) > 0;
  const first = (ids: number[]) => ids.find(played) ?? null;
  const pick = (id: number | null): ArmbandPick | null =>
    id == null ? null : { id, name: nameOf(id), points: stats.get(id)?.total_points ?? 0 };
  const cap = xi.filter((p) => p.is_captain).map((p) => p.element);
  const vice = xi.filter((p) => p.is_vice_captain).map((p) => p.element);
  const ranked = xi.map((p) => p.element).sort((a, b) => (model[String(b)] ?? 0) - (model[String(a)] ?? 0));
  return {
    gameweek,
    mine: pick(first([...cap, ...vice])),
    model: pick(first(ranked.slice(0, 2))),
    multiplier: Math.max(1, ...xi.map((p) => p.multiplier)),
  };
}
