import type { SeasonHistory } from "./snapshots";

/** The manager's points over their last `n` finished gameweeks, oldest first, up to and including
 * `uptoGw` when given (a recap of an older week shows the run that led to it). Weeks without points
 * are skipped. Pure. */
export function recentPoints(
  history: SeasonHistory | null | undefined,
  n = 7,
  uptoGw?: number | null,
): { gameweek: number; points: number }[] {
  const rows = (history?.gameweeks ?? []).filter(
    (g): g is typeof g & { gameweek: number; points: number } =>
      g.gameweek != null && g.points != null && (uptoGw == null || g.gameweek <= uptoGw),
  );
  return rows.slice(-n).map((g) => ({ gameweek: g.gameweek, points: g.points }));
}

/** The last `n` of `series` from before `liveGw`: the live card never ends its line on the week being
 * played, whose points are partial (FPL lists the current week in a manager's history once its
 * deadline passes). Pure. */
export function beforeWeek<T extends { gameweek: number }>(series: T[], liveGw: number, n = 7): T[] {
  return series.filter((s) => s.gameweek < liveGw).slice(-n);
}
