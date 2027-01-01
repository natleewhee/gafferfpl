import type { CaptainWeek, HistoryGameweek, SeasonHistory } from "./snapshots";

/* The trophy room: the season's best, and funniest, moments. Worked out from the history the app
 * already has, so the cabinet keeps itself up to date. */

export type TrophyKind = "cup" | "armband" | "bench" | "medal" | "flame" | "shield" | "rocket";
export type Trophy = {
  kind: TrophyKind;
  /** On the shelf's plate. */
  title: string;
  value: string;
  /** When it happened. */
  when: string;
  /** The line shown when it is taken off the shelf. */
  story: string;
};

/** What the cabinet has room for: three shelves of two. */
export const SHELF_SPACES = 6;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const rank = (n: number) => n.toLocaleString("en-GB");
type Played = HistoryGameweek & { gameweek: number; points: number };

/** The longest run of consecutive weeks above FPL's average (the latest, if two are as long). */
export function bestRun(played: Played[]): { from: number; to: number; weeks: number } | null {
  let best: { from: number; to: number; weeks: number } | null = null;
  let run: { from: number; to: number; weeks: number } | null = null;
  for (const g of [...played].sort((a, b) => a.gameweek - b.gameweek)) {
    if (!num(g.average) || g.points <= g.average) {
      run = null;
      continue;
    }
    run = run && run.to === g.gameweek - 1 ? { from: run.from, to: g.gameweek, weeks: run.weeks + 1 } : { from: g.gameweek, to: g.gameweek, weeks: 1 };
    if (!best || run.weeks >= best.weeks) best = run;
  }
  return best;
}

/** The trophies won so far, most important first, never more than the shelves hold.
 * `captainWeeks` is only kept for the app's own team; without it another trophy takes that place. */
export function trophies(history: SeasonHistory, captainWeeks?: CaptainWeek[] | null): Trophy[] {
  const played = history.gameweeks.filter((g): g is Played => num(g.gameweek) && num(g.points));
  if (!played.length) return [];
  const top = <T,>(rows: T[], score: (r: T) => number) => rows.reduce<T | null>((b, r) => (b == null || score(r) > score(b) ? r : b), null);
  const out: Trophy[] = [];

  const week = top(played, (g) => g.points)!;
  const over = num(week.average) ? week.points - week.average : null;
  out.push({
    kind: "cup",
    title: "Best week",
    value: `${week.points} pts`,
    when: `GW${week.gameweek}`,
    story: over != null && over > 0 ? `${over} more than the average manager that week.` : "Your highest score of the season so far.",
  });

  const cap = top(captainWeeks ?? [], (w) => w.captainPoints * w.multiplier);
  if (cap && cap.captainPoints > 0) {
    out.push({
      kind: "armband",
      title: "Captain haul",
      value: `${cap.captainPoints * cap.multiplier} pts`,
      when: `GW${cap.gameweek}`,
      story: `${cap.captain} scored ${cap.captainPoints}, ${cap.multiplier === 3 ? "tripled" : "doubled"} by the armband.`,
    });
  }

  const bench = top(played.filter((g) => num(g.benchPoints) && g.benchPoints > 0), (g) => g.benchPoints!);
  if (bench) {
    out.push({
      kind: "bench",
      title: "Bench disaster",
      value: `${bench.benchPoints} pts`,
      when: `GW${bench.gameweek}`,
      story: `${bench.benchPoints} ${bench.benchPoints === 1 ? "point" : "points"} sat and watched. You scored ${bench.points} without them.`,
    });
  }

  const ranked = top(played.filter((g) => num(g.rank) && g.rank > 0), (g) => -g.rank!);
  if (ranked) {
    out.push({
      kind: "medal",
      title: "Best GW rank",
      value: rank(ranked.rank!),
      when: `GW${ranked.gameweek}`,
      story: `Your ${ranked.points} points ranked ${rank(ranked.rank!)} in the world for the week.`,
    });
  }

  const run = bestRun(played);
  if (run && run.weeks >= 2) {
    out.push({
      kind: "flame",
      title: "Hot streak",
      value: `${run.weeks} weeks`,
      when: `GW${run.from}–${run.to}`,
      story: `${run.weeks} weeks in a row above the average.`,
    });
  }

  const past = top(history.seasons.filter((s) => num(s.rank) && s.rank > 0), (s) => -s.rank!);
  if (past) {
    out.push({
      kind: "shield",
      title: "Best finish",
      value: rank(past.rank!),
      when: past.season ?? "Past season",
      story: `Your best overall finish${num(past.totalPoints) ? `, with ${rank(past.totalPoints)} points` : ""}.`,
    });
  }

  const inOrder = [...played].sort((a, b) => a.gameweek - b.gameweek);
  const climbs = inOrder.flatMap((g, i) => {
    const before = inOrder[i - 1];
    if (!before || before.gameweek !== g.gameweek - 1 || !num(before.overallRank) || !num(g.overallRank)) return [];
    return before.overallRank > g.overallRank ? [{ gameweek: g.gameweek, from: before.overallRank, to: g.overallRank }] : [];
  });
  const climb = top(climbs, (c) => c.from - c.to);
  if (climb) {
    out.push({
      kind: "rocket",
      title: "Biggest climb",
      value: `+${rank(climb.from - climb.to)}`,
      when: `GW${climb.gameweek}`,
      story: `Overall rank ${rank(climb.from)} to ${rank(climb.to)} in one week.`,
    });
  }
  return out.slice(0, SHELF_SPACES);
}
