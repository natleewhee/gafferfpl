/* The History card's rank line and its summary. Pure, so it is unit-tested.
 *
 * Rank is drawn on a log scale: moving from 56k to 242k is the same kind of fall as 1M to 4M, and on the
 * old linear scale (56k to a GW1 of 4.1M) it was about 4 px high, which read as flat. */

export function compactRank(n: number | null | undefined): string {
  if (n == null) return "—";
  // from 999,500 it would round to "1000k", so it is already a million
  if (n >= 999_500) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return `${n}`;
}

/** y for a rank between `top` (best rank) and `bottom` (worst), log-scaled over the ranks shown. */
export function rankY(rank: number, best: number, worst: number, top: number, bottom: number): number {
  const lo = Math.log10(Math.max(1, best));
  const hi = Math.log10(Math.max(1, worst));
  if (hi === lo) return (top + bottom) / 2;
  const t = (Math.log10(Math.max(1, rank)) - lo) / (hi - lo);
  return top + Math.min(1, Math.max(0, t)) * (bottom - top);
}

export type RankWeek = { gameweek: number; overallRank: number | null };

export type RankSummary = {
  current: number;
  /** the best overall rank so far and when; null when that is now */
  best: { rank: number; gameweek: number } | null;
  /** change over the last `weeks` gameweeks: positive = places gained */
  recent: { gained: number; weeks: number } | null;
  /** change since the first gameweek shown: positive = places gained */
  season: { gained: number; from: number } | null;
};

export const RECENT_WEEKS = 3;

export function rankSummary(weeks: RankWeek[], recentWeeks = RECENT_WEEKS): RankSummary | null {
  const ranked = weeks.filter((w): w is { gameweek: number; overallRank: number } => w.overallRank != null);
  if (!ranked.length) return null;
  const last = ranked[ranked.length - 1];
  let best = ranked[0];
  for (const w of ranked) if (w.overallRank < best.overallRank) best = w;
  // "in 3 GWs" means gameweeks, not entries: a missing week or a null rank must not stretch it
  let back: (typeof ranked)[number] | null = null;
  for (const w of ranked) if (w.gameweek <= last.gameweek - recentWeeks) back = w;
  const first = ranked[0];
  return {
    current: last.overallRank,
    best: best.overallRank < last.overallRank ? { rank: best.overallRank, gameweek: best.gameweek } : null,
    recent: back && back.overallRank !== last.overallRank ? { gained: back.overallRank - last.overallRank, weeks: last.gameweek - back.gameweek } : null,
    season: ranked.length > 1 && first.overallRank !== last.overallRank ? { gained: first.overallRank - last.overallRank, from: first.overallRank } : null,
  };
}
