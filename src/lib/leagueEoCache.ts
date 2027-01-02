/* A mini-league's EO for one gameweek, kept in local storage so the Live tab asks the server once per
 * league per gameweek (reading every manager's picks is the slow part). Keyed by gameweek and league;
 * writing a new gameweek's entry clears the older ones. Storage that is missing or full just means
 * the next visit asks again. */

import type { EoGroup } from "@/lib/eoTypes";
import { readJson, removeItem, writeJson } from "@/lib/storage";

const PREFIX = "gafferfpl:leagueEo:";
/** The Leagues tab's own choice of league, shared so both tabs open on the same one. */
export const LEAGUE_ID_KEY = "fplforecast:selectedLeagueId";
export const LEAGUE_LIST_KEY = "gafferfpl:vsFieldLeagues";
/** The leagues the live league feed watches (leagueWatch.ts). */
export const WATCHED_LEAGUES_KEY = "gafferfpl:watchedLeagues";

export const leagueEoKey = (gameweek: number, leagueId: number): string => `${PREFIX}${gameweek}:${leagueId}`;

/** A stored group, or null when it is missing, malformed or for another gameweek. */
export function readLeagueEo(gameweek: number, leagueId: number): EoGroup | null {
  const g = readJson<Partial<EoGroup> | null>(leagueEoKey(gameweek, leagueId), null);
  if (!g || g.id !== "league" || g.gameweek !== gameweek || !g.eo || typeof g.eo !== "object" || typeof g.label !== "string") return null;
  if (!Array.isArray(g.managers)) return null; // stored by a build that didn't keep the managers: ask again
  return g as EoGroup;
}

export function writeLeagueEo(gameweek: number, leagueId: number, group: EoGroup): void {
  writeJson(leagueEoKey(gameweek, leagueId), group);
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX) && !k.startsWith(`${PREFIX}${gameweek}:`)) removeItem(k);
    }
  } catch {
    // nothing to clear
  }
}
