/* Stats built from data the forecast already carries: a player's last few weeks, his market, your
 * season and every team's run of fixtures. Kept apart from the components so the sums can be tested. */

import type { CaptainWeek, HistoryGameweek, OpponentLeg, PoolPlayer, PriceWatch } from "./snapshots";
import { cellFor, LAST_GAMEWEEK, type TickerCell } from "./fixtureTicker";
import { compact, priceSignal } from "./priceWatch";

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const round1 = (v: number) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- a player's last few weeks

export type RecentRow = {
  gameweek: number | null;
  points: number | null; // null = didn't play
  minutes: number | null;
  expected: number | null; // the model's xP frozen before that deadline; null = none was frozen
};

export type RecentSummary = {
  weeks: number;
  played: number; // weeks with any minutes
  starts60: number; // weeks with 60+ minutes
  /** points and xP over the weeks that have both, so a missing prediction doesn't skew the gap */
  compared: number;
  points: number;
  expected: number;
};

/** The player's recent weeks, oldest first, lined up on the right (the lists all end at the latest
 * week, and an older forecast may carry fewer gameweek labels than points). */
export function recentRows(
  gameweeks: number[] | null | undefined,
  p: { recentPoints?: (number | null)[]; recentMinutes?: (number | null)[]; recentExpected?: (number | null)[] },
): RecentRow[] {
  const pts = p.recentPoints ?? [];
  const mins = p.recentMinutes ?? [];
  const exp = p.recentExpected ?? [];
  const gws = gameweeks ?? [];
  const n = pts.length;
  const at = <T,>(list: T[], i: number): T | null => {
    const k = list.length - n + i;
    return k >= 0 && k < list.length ? list[k] : null;
  };
  return pts.map((points, i) => ({
    gameweek: at(gws, i),
    points: num(points) ? points : null,
    minutes: ((m) => (num(m) ? m : null))(at(mins, i)),
    expected: ((e) => (num(e) ? e : null))(at(exp, i)),
  }));
}

export function recentSummary(rows: RecentRow[]): RecentSummary {
  let played = 0, starts60 = 0, compared = 0, points = 0, expected = 0;
  for (const r of rows) {
    // without a minutes figure (an older forecast), any points mean he played
    if (r.minutes != null ? r.minutes > 0 : r.points != null) played += 1;
    if ((r.minutes ?? 0) >= 60) starts60 += 1;
    if (r.expected != null) {
      compared += 1;
      points += r.points ?? 0;
      expected += r.expected;
    }
  }
  return { weeks: rows.length, played, starts60, compared, points, expected: round1(expected) };
}

/** One line on how his points compare with what the model expected. Null when nothing to compare. */
export function versusExpected(s: RecentSummary): string | null {
  if (s.compared === 0) return null;
  const gap = round1(s.points - s.expected);
  const over = s.compared === s.weeks ? `last ${s.weeks}` : `${s.compared} of the last ${s.weeks}`;
  if (Math.abs(gap) < 1) return `${s.points} pts in the ${over} GWs, about what the model expected (${s.expected.toFixed(1)}).`;
  return `${s.points} pts in the ${over} GWs, ${Math.abs(gap).toFixed(1)} ${gap > 0 ? "more" : "fewer"} than the model expected (${s.expected.toFixed(1)}).`;
}

/** One line on minutes: how often he's started, which is what rotation risk comes down to. */
export function minutesLine(s: RecentSummary, rows: RecentRow[]): string | null {
  if (rows.length === 0 || rows.every((r) => r.minutes == null)) return null;
  if (s.starts60 === s.weeks) return `60+ minutes in all of the last ${s.weeks}.`;
  if (s.played === 0) return `Hasn't played in the last ${s.weeks}.`;
  return `60+ minutes in ${s.starts60} of the last ${s.weeks}; played in ${s.played}.`;
}

// ---------------------------------------------------------------- market

export type MarketRow = { label: string; value: string; tone?: "up" | "down" };

/** Ownership, this week's net transfers and which way his price is heading, from FPL's own figures. */
export function marketRows(p: { selectedByPercent?: number | null; price?: number | null; priceWatch?: PriceWatch | null }): MarketRow[] {
  const rows: MarketRow[] = [];
  if (num(p.selectedByPercent)) rows.push({ label: "Owned by", value: `${p.selectedByPercent.toFixed(1)}% of managers` });
  const w = p.priceWatch;
  if (w && num(w.netTransfers)) {
    rows.push({ label: "Transfers this GW", value: `${compact(w.netTransfers)} net`, tone: w.netTransfers > 0 ? "up" : w.netTransfers < 0 ? "down" : undefined });
  }
  if (w) {
    const moved = num(w.changeThisGw) ? w.changeThisGw : 0;
    const signal = priceSignal(w);
    const parts: string[] = [];
    if (moved !== 0) parts.push(`${moved > 0 ? "up" : "down"} £${(Math.abs(moved) / 10).toFixed(1)}m this GW`);
    if (signal) parts.push(signal === "rise" ? "may rise soon" : "may fall soon");
    const price = num(p.price) ? `£${p.price.toFixed(1)}m` : null;
    const value = [price, parts.length ? parts.join(", ") : "steady"].filter(Boolean).join(" · ");
    const tone = signal === "rise" || (!signal && moved > 0) ? "up" : signal === "fall" || (!signal && moved < 0) ? "down" : undefined;
    rows.push({ label: "Price", value, tone });
  }
  return rows;
}

// ---------------------------------------------------------------- your season

export type SeasonSummary = {
  weeks: number;
  average: number;
  best: { gameweek: number; points: number } | null;
  worst: { gameweek: number; points: number } | null;
  benchPoints: number;
  transfers: number;
  hitPoints: number;
  hitWeeks: number;
  captain: CaptainSummary | null;
  /** points against FPL's gameweek average, over the weeks that carry one; null when none does */
  vsAverage: { weeks: number; above: number; perGw: number } | null;
  /** the same against the top 1k's average score, over the weeks it was recorded */
  vsTop1k: { weeks: number; above: number; perGw: number } | null;
};

export type CaptainSummary = {
  weeks: number;
  /** what the armband added on top of his normal points */
  extraPoints: number;
  /** weeks the armband was on the XI's top scorer (or level with him) */
  bestPicked: number;
  /** extra points the top scorer would have added, over the weeks the armband missed him */
  missed: number;
};

export function captainSummary(weeks: CaptainWeek[] | null | undefined): CaptainSummary | null {
  if (!weeks || weeks.length === 0) return null;
  let extraPoints = 0, bestPicked = 0, missed = 0;
  for (const w of weeks) {
    const extra = Math.max(1, w.multiplier) - 1;
    extraPoints += w.captainPoints * extra;
    if (w.captainPoints >= w.bestPoints) bestPicked += 1;
    else missed += (w.bestPoints - w.captainPoints) * extra;
  }
  return { weeks: weeks.length, extraPoints, bestPicked, missed };
}

export function seasonSummary(gameweeks: HistoryGameweek[], captainWeeks?: CaptainWeek[] | null): SeasonSummary | null {
  const played = gameweeks.filter((g): g is HistoryGameweek & { gameweek: number; points: number } => num(g.gameweek) && num(g.points));
  if (played.length === 0) return null;
  let best = played[0], worst = played[0], total = 0, bench = 0, transfers = 0, hitPoints = 0, hitWeeks = 0;
  let avgWeeks = 0, above = 0, margin = 0;
  let kWeeks = 0, kAbove = 0, kMargin = 0;
  for (const g of played) {
    if (num(g.top1k)) {
      kWeeks += 1;
      kMargin += g.points - g.top1k;
      if (g.points > g.top1k) kAbove += 1;
    }
    if (num(g.average)) {
      avgWeeks += 1;
      margin += g.points - g.average;
      if (g.points > g.average) above += 1;
    }
    total += g.points;
    if (g.points > best.points) best = g;
    if (g.points < worst.points) worst = g;
    bench += num(g.benchPoints) ? g.benchPoints : 0;
    transfers += num(g.transfers) ? g.transfers : 0;
    if (num(g.hit) && g.hit > 0) {
      hitPoints += g.hit;
      hitWeeks += 1;
    }
  }
  return {
    weeks: played.length,
    average: round1(total / played.length),
    best: { gameweek: best.gameweek, points: best.points },
    worst: { gameweek: worst.gameweek, points: worst.points },
    benchPoints: bench,
    transfers,
    hitPoints,
    hitWeeks,
    vsAverage: avgWeeks ? { weeks: avgWeeks, above, perGw: round1(margin / avgWeeks) } : null,
    vsTop1k: kWeeks ? { weeks: kWeeks, above: kAbove, perGw: round1(kMargin / kWeeks) } : null,
    captain: captainSummary(captainWeeks),
  };
}

// ---------------------------------------------------------------- every team's run of fixtures

export type TeamRun = {
  team: string;
  cells: TickerCell[];
  fixtures: number;
  /** each fixture scores 6 minus FPL's difficulty (a 1 is worth 5, a 5 is worth 1); a blank scores 0 */
  ease: number;
  averageDifficulty: number | null;
  tag: "easy" | "tough" | null;
};

export const RUN_TAGS = 3; // how many teams at each end get "easy run" / "tough run"
const UNRATED = 3; // a fixture FPL hasn't rated counts as middling

/** All twenty teams against their next few opponents, easiest run first. Read from the pool: every
 * player on a team shares its fixtures, so the first one listed stands in for the team. */
export function teamRuns(pool: Pick<PoolPlayer, "team" | "opponents">[], firstGameweek: number, horizon = 5): { gameweeks: number[]; rows: TeamRun[] } {
  const byTeam = new Map<string, OpponentLeg[][]>();
  for (const p of pool) {
    if (!p.team || byTeam.has(p.team) || !Array.isArray(p.opponents)) continue;
    byTeam.set(p.team, p.opponents);
  }
  const span = Math.max(0, Math.min(horizon, LAST_GAMEWEEK - firstGameweek + 1, ...[...byTeam.values()].map((o) => o.length)));
  const gameweeks = Array.from({ length: span }, (_, i) => firstGameweek + i);
  const rows: TeamRun[] = [...byTeam.entries()].map(([team, opps]) => {
    const legs = opps.slice(0, span);
    const flat = legs.flat();
    const ratings = flat.map((l) => (num(l.fdrRating) ? l.fdrRating : UNRATED));
    return {
      team,
      cells: legs.map(cellFor),
      fixtures: flat.length,
      ease: ratings.reduce((s, r) => s + (6 - r), 0),
      averageDifficulty: ratings.length ? round1(ratings.reduce((s, r) => s + r, 0) / ratings.length) : null,
      tag: null,
    };
  });
  rows.sort((a, b) => b.ease - a.ease || a.team.localeCompare(b.team));
  if (rows.length >= RUN_TAGS * 2) {
    rows.slice(0, RUN_TAGS).forEach((r) => (r.tag = "easy"));
    rows.slice(-RUN_TAGS).forEach((r) => (r.tag = "tough"));
  }
  return { gameweeks, rows };
}
