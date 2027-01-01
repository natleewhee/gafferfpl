/* Your starting XI vs the model's, on real points. Each week the model's XI is the best legal lineup
 * from YOUR fifteen by its forecast frozen before that deadline (data/predictions), its bench ordered
 * the way the model orders one (backup keeper first, then by projection). FPL's autosub rules then
 * apply to it on the real minutes. Yours is what FPL counted: every pick with a multiplier, after
 * autosubs. The armband is left out of both (the captain comparison is armbandVsModel's), and Bench
 * Boost weeks are skipped, since all fifteen count. */

import { autosubs, isValidFormation, type PlayerStatus, type Position } from "./liveBlend";

export type LineupWeek = {
  gameweek: number;
  /** what your XI scored, armband not doubled */
  mine: number;
  /** what the model's XI from the same fifteen would have scored */
  model: number;
  /** the same eleven names started (before autosubs) */
  sameXi: boolean;
};

export type LineupVsModel = {
  weeks: (LineupWeek & { delta: number })[];
  /** your points minus the model's, summed over the weeks */
  net: number;
  differed: number;
  wonDiffs: number;
  lostDiffs: number;
};

const NEED: Record<Position, [number, number]> = { GKP: [1, 1], DEF: [3, 5], MID: [2, 5], FWD: [1, 3] };

/** The highest-projected legal XI from a fifteen (missing projections count as 0). */
export function bestXi(ids: number[], positionOf: (id: number) => Position | undefined, xp: (id: number) => number): number[] | null {
  const by = (p: Position) => ids.filter((id) => positionOf(id) === p).sort((a, b) => xp(b) - xp(a));
  const gk = by("GKP"), def = by("DEF"), mid = by("MID"), fwd = by("FWD");
  if (!gk.length) return null;
  let best: { ids: number[]; sum: number } | null = null;
  for (let d = NEED.DEF[0]; d <= NEED.DEF[1]; d++)
    for (let m = NEED.MID[0]; m <= NEED.MID[1]; m++) {
      const f = 10 - d - m;
      if (f < NEED.FWD[0] || f > NEED.FWD[1] || d > def.length || m > mid.length || f > fwd.length) continue;
      const pick = [gk[0], ...def.slice(0, d), ...mid.slice(0, m), ...fwd.slice(0, f)];
      const sum = pick.reduce((n, id) => n + xp(id), 0);
      if (!best || sum > best.sum) best = { ids: pick, sum };
    }
  return best?.ids ?? null;
}

type Pick = { element: number; position: number; multiplier: number };
type LiveEl = { id: number; stats: { minutes?: number; total_points?: number } };

/** One week from the raw files; null for a Bench Boost week or a squad the rules can't line up. */
export function lineupWeek(
  gameweek: number,
  picks: Pick[],
  chip: string | null | undefined,
  model: Record<string, number | null>,
  live: LiveEl[],
  positionOf: (id: number) => Position | undefined,
): LineupWeek | null {
  if (chip === "bboost" || picks.length !== 15) return null;
  const stats = new Map(live.map((e) => [e.id, e.stats]));
  const points = (id: number) => stats.get(id)?.total_points ?? 0;
  const ids = picks.map((p) => p.element);
  const xp = (id: number) => model[String(id)] ?? 0;
  if (ids.some((id) => !positionOf(id))) return null;
  const xi = bestXi(ids, positionOf, xp);
  if (!xi || !isValidFormation(xi.map((id) => positionOf(id)!))) return null;
  const bench = ids
    .filter((id) => !xi.includes(id))
    .sort((a, b) => Number(positionOf(b) === "GKP") - Number(positionOf(a) === "GKP") || xp(b) - xp(a));
  const statusById: Record<number, PlayerStatus> = {};
  for (const id of ids) statusById[id] = (stats.get(id)?.minutes ?? 0) > 0 ? "finished" : "didNotPlay";
  const positionById = Object.fromEntries(ids.map((id) => [id, positionOf(id)!])) as Record<number, Position>;
  const { lineup } = autosubs(xi, bench, statusById, positionById);
  const mineXi = new Set(picks.filter((p) => p.position <= 11).map((p) => p.element));
  return {
    gameweek,
    mine: picks.reduce((n, p) => n + points(p.element) * Math.min(1, p.multiplier), 0),
    model: lineup.reduce((n, id) => n + points(id), 0),
    sameXi: xi.length === mineXi.size && xi.every((id) => mineXi.has(id)),
  };
}

export function lineupVsModel(input: (LineupWeek | null)[]): LineupVsModel | null {
  const weeks = input
    .filter((w): w is LineupWeek => w != null)
    .sort((a, b) => a.gameweek - b.gameweek)
    .map((w) => ({ ...w, delta: w.mine - w.model }));
  if (weeks.length === 0) return null;
  const diffs = weeks.filter((w) => !w.sameXi);
  return {
    weeks,
    net: weeks.reduce((s, w) => s + w.delta, 0),
    differed: diffs.length,
    wonDiffs: diffs.filter((w) => w.delta > 0).length,
    lostDiffs: diffs.filter((w) => w.delta < 0).length,
  };
}
