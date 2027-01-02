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

export type WatchStore = SwingStore & { at: string };

export function parseWatchStore(raw: unknown): WatchStore | null {
  const s = parseStore(raw) as Partial<WatchStore> | null;
  return s && typeof s.at === "string" ? (s as WatchStore) : null;
}

export type LeagueEffect = {
  label: string;
  /** points gained on the league's average; negative when it costs you */
  impact: number;
  /** rivals you gain on and lose to, biggest swing first */
  gain: string[];
  lose: string[];
  rivals: number;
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
  };
}

/** It moves you against someone in the league. */
export const matters = (x: LeagueEffect): boolean => x.gain.length > 0 || x.lose.length > 0;

function who(names: string[], rivals: number): string {
  if (names.length === rivals && rivals > 1) return `all ${rivals}`;
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

/** "gain on all 11", "lose to Dan, Sam", "gain on 7 of 11, lose to Dan", "no change". */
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
