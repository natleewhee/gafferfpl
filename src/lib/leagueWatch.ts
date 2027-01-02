/* The live league feed: every goal, assist and card in any match, priced against the mini-leagues you
 * watch ("Mbeumo goal +5: Pub League −0.8, lose to Dan, Sam"). Events are found the way Swings finds
 * them (swings.ts), and the league's picks come from /api/league/eo. Pure; React is in LeagueWatch.tsx.
 *
 * Against one rival an event moves you by its points × (your multiplier − theirs). Against the league
 * it moves you by the average of those, which is points × (your multiplier − EO/100). */

import type { EoGroup } from "@/lib/eoTypes";
import { eventImpact, groupLiveAverage, myLivePoints, type Multipliers } from "@/lib/importance";
import type { LiveElement } from "@/lib/liveBlend";
import { parseStore, type SwingEvent, type SwingStore } from "@/lib/swings";

export const MAX_WATCHED = 3;
export const WATCH_STORE_KEY = "gafferfpl:leagueFeed";
export const WATCH_MAX_EVENTS = 80;
/** Events that interrupt with a banner; the rest of FEED_EVENTS only join the feed. */
export const BANNER_EVENTS: ReadonlySet<string> = new Set(["goals_scored", "assists", "own_goals", "penalties_saved", "penalties_missed", "red_cards"]);
export const FEED_EVENTS: ReadonlySet<string> = new Set([...BANNER_EVENTS, "yellow_cards", "clean_sheets", "defensive_contribution", "bonus"]);
/** Coming back after longer than this, what was missed goes to the feed without a banner. */
export const BANNER_MAX_GAP_MS = 30 * 60_000;

/** The saved choice: up to three league ids, each once. */
export function parseWatched(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is number => Number.isInteger(x) && x > 0))].slice(0, MAX_WATCHED);
}

/** Adds or removes a league; a fourth is ignored. */
export function toggleWatched(ids: number[], id: number): number[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  return ids.length >= MAX_WATCHED ? ids : [...ids, id];
}

export type WatchStore = SwingStore & { at: string; settled?: true };

/** Bonus changes every minute of a match and clean sheets come and go, so both join the feed once, at full time. */
const AT_FULL_TIME: ReadonlySet<string> = new Set(["bonus", "clean_sheets"]);

export function settledLive(live: Record<number, LiveElement | undefined>): Record<number, Pick<LiveElement, "breakdown">> {
  const out: Record<number, Pick<LiveElement, "breakdown">> = {};
  for (const [id, el] of Object.entries(live)) {
    if (el) out[Number(id)] = { breakdown: el.fixtureFinished ? el.breakdown : el.breakdown?.filter((b) => !AT_FULL_TIME.has(b.identifier)) };
  }
  return out;
}

export type FeedEvent = SwingEvent & { big: boolean };

/** One row per player and check of the scores: "Gabriel goal, clean sheet +10". */
export function feedEvents(events: SwingEvent[]): FeedEvent[] {
  const rows = new Map<string, FeedEvent>();
  for (const e of events) {
    const id = `${e.at}:${e.playerId}`;
    const big = BANNER_EVENTS.has(e.identifier);
    const row = rows.get(id);
    if (!row) rows.set(id, { ...e, key: id, big });
    else {
      // what a goal alert would be for reads first
      row.label = big && !row.big ? `${e.label}, ${row.label}` : `${row.label}, ${e.label}`;
      row.points += e.points;
      row.big ||= big;
    }
  }
  return [...rows.values()];
}

export function parseWatchStore(raw: unknown): WatchStore | null {
  const s = parseStore(raw) as Partial<WatchStore> | null;
  if (!s || typeof s.at !== "string") return null;
  if (s.settled) return s as WatchStore;
  // saved by the build that listed every change in live bonus: forget those, full time brings them back once
  const drop = <T,>(rows: T[], id: (r: T) => string) => rows.filter((r) => !AT_FULL_TIME.has(id(r)));
  return {
    ...(s as WatchStore),
    settled: true,
    events: drop(s.events!, (e) => e.identifier),
    totals: Object.fromEntries(Object.entries(s.totals!).map(([k, rows]) => [k, drop(rows, (r) => r[0])])),
  };
}

export type LeagueEffect = {
  label: string;
  /** points gained on the league's average; negative when it costs you */
  impact: number;
  /** rivals you gain on and lose to, biggest swing first */
  gain: string[];
  lose: string[];
  rivals: number;
  /** you or someone in the league has the player */
  held: boolean;
};

/** First names, with the last initial where two share one. */
export function shortNames(names: string[]): string[] {
  const parts = names.map((n) => n.trim().split(/\s+/));
  const firsts = parts.map((p) => p[0].toLowerCase());
  return parts.map((p, i) => (p.length > 1 && firsts.indexOf(firsts[i]) !== firsts.lastIndexOf(firsts[i]) ? `${p[0]} ${p[p.length - 1][0]}` : p[0]));
}

export function leagueEffect(e: Pick<SwingEvent, "playerId" | "points" | "mult">, league: EoGroup): LeagueEffect {
  const managers = league.managers ?? [];
  const short = shortNames(managers.map((m) => m.name));
  const moves = managers.map((m, i) => ({ name: short[i], d: e.points * (e.mult - (m.mult[String(e.playerId)] ?? 0)) }));
  const names = (sign: 1 | -1) =>
    moves.filter((m) => m.d * sign > 0).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).map((m) => m.name);
  return {
    label: league.label,
    impact: eventImpact(e.points, e.mult, league.eo[String(e.playerId)] ?? 0),
    gain: names(1),
    lose: names(-1),
    rivals: managers.length,
    held: e.mult !== 0 || managers.some((m) => (m.mult[String(e.playerId)] ?? 0) > 0),
  };
}

/** It moves you against someone in the league. */
export const matters = (x: LeagueEffect): boolean => x.gain.length > 0 || x.lose.length > 0;

function who(names: string[], rivals: number): string {
  if (names.length === rivals && rivals > 1) return `all ${rivals}`;
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** "gain on all 11", "lose to Dan, Sam and 6 more", "gain on 7 of 11, lose to Dan", "no change". */
export function effectText(x: LeagueEffect): string {
  const { gain, lose, rivals } = x;
  if (!matters(x)) return "no change";
  if (!lose.length) return `gain on ${who(gain, rivals)}`;
  if (!gain.length) return `lose to ${who(lose, rivals)}`;
  // both: name the smaller side and count the other
  return gain.length <= lose.length
    ? `gain on ${who(gain, rivals)}, lose to ${lose.length} of ${rivals}`
    : `lose to ${who(lose, rivals)}, gain on ${gain.length} of ${rivals}`;
}

/** Where you stand against the league's average right now: points (after hits), and how many more of your
 * players are still to kick off than theirs (a captain counts once). */
export function leagueStanding(
  mult: Multipliers,
  hit: number,
  league: EoGroup,
  live: Record<number, LiveElement | undefined>,
): { points: number; toPlay: number } {
  const waiting = (m: Record<string, number>) =>
    Object.entries(m).filter(([id, x]) => x > 0 && live[Number(id)] && !live[Number(id)]!.fixtureStarted).length;
  const managers = league.managers ?? [];
  const theirs = managers.length ? managers.reduce((s, m) => s + waiting(m.mult), 0) / managers.length : 0;
  return {
    points: myLivePoints(mult, live) - hit - groupLiveAverage(league.eo, live, league.avgHit ?? 0),
    toPlay: waiting(mult) - theirs,
  };
}

export type AlertLine = { key: string; name: string; label: string; points: number; effects: LeagueEffect[] };
export type Alert<L extends AlertLine = AlertLine> = { key: string; lines: L[]; moves: boolean };

const biggest = (l: AlertLine) => l.effects.reduce((m, x) => (Math.abs(x.impact) > Math.abs(m) ? x.impact : m), 0);

/** What to pop up for the events of a poll: one each for those that move you, the biggest first, then the
 * ones that don't, together. */
export function alertsFor<L extends AlertLine>(lines: L[]): Alert<L>[] {
  const movers = lines.filter((l) => l.effects.some(matters)).sort((a, b) => Math.abs(biggest(b)) - Math.abs(biggest(a)));
  const rest = lines.filter((l) => !l.effects.some(matters)).sort((a, b) => b.points - a.points); // a goal before its assist
  return [
    ...movers.map((l) => ({ key: l.key, lines: [l], moves: true })),
    ...(rest.length ? [{ key: rest.map((l) => l.key).join("+"), lines: rest, moves: false }] : []),
  ];
}

/** Whether the alert is good (1), bad (-1) or nothing much (0) for you, by its biggest swing. */
export function alertTone(a: Alert): 1 | 0 | -1 {
  const n = a.moves ? biggest(a.lines[0]) : 0;
  return Math.abs(n) < 0.05 ? 0 : n > 0 ? 1 : -1;
}

/** Under events that move nobody: nobody has the player, or you all have him equally. */
export const noMoveText = (lines: AlertLine[]): string =>
  lines.some((l) => l.effects.some((x) => x.held)) ? "No change in your leagues." : `None of you have ${lines.length > 1 ? "them" : "him"}.`;

/** The same alert as plain text, for a desktop notification. */
export function alertText(a: Alert): { title: string; body: string } {
  const signed = (n: number, dp: number) => `${n < 0 ? "\u2212" : "+"}${Math.abs(n).toFixed(dp)}`;
  return {
    title: a.lines.map((l) => `${l.name} ${l.label}${a.moves ? ` ${signed(l.points, 0)}` : ""}`).join(", "),
    body: a.moves
      ? a.lines[0].effects.filter(matters).map((x) => `${x.label} ${signed(x.impact, 1)}: ${effectText(x)}`).join("\n")
      : noMoveText(a.lines),
  };
}
