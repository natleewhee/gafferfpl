/* Shared shapes for "vs the field": effective ownership (EO) of a comparison group, as stored on disk
 * (top 1k, written once per gameweek by scripts/snapshot_eo.py) and as sent to the Live tab.
 *
 * EO of a player in a group = 100 × (sum of the group's multipliers for him) ÷ managers in the group,
 * where a multiplier is 0 (not owned or benched), 1 (in the XI), 2 (captain) or 3 (triple captain).
 * So EO runs 0–300%. Importance of a player for you = your multiplier × 100 − the group's EO. */

export type EoGroupId = "top1k" | "overall" | "league";

/** The file `data/eo/top1k-gw{N}.json`. Only players with EO > 0 are listed. */
export type EoSnapshotFile = {
  gw: number;
  asOf: string; // ISO time the picks were read (after the deadline)
  n: number; // managers read (1,000 when every pick call answered)
  eo: Record<string, number>; // element id -> EO %, one decimal
  benchOwn?: Record<string, number>; // element id -> % of the group with him on the bench
  captainPct?: Record<string, number>; // element id -> % of the group captaining him (triple captain included)
  chips?: Record<string, number>; // chip name ("3xc", "bboost", "freehit", "wildcard", "manager") -> % of the group playing it
  avgHit?: number; // average transfer cost the group paid this gameweek, in points
};

/** One comparison group as the Live tab receives it. */
export type EoGroup = {
  id: EoGroupId;
  label: string; // "Top 1k", "Overall", or the league's name
  gameweek: number;
  n: number; // managers behind the numbers; 0 when `proxy` is true
  asOf: string | null;
  eo: Record<string, number>; // element id -> EO %
  captainPct?: Record<string, number>;
  avgHit?: number;
  /** True when `eo` is plain ownership % (FPL's selected_by_percent), not real EO: it counts benched
   * players and ignores the captain. The screen says "ownership, not EO" when this is set. */
  proxy?: boolean;
  /** League groups only: the managers behind the numbers, so an event can say which of them it helps. */
  managers?: EoManager[];
};

/** One rival: how many times each player's points count for them this gameweek (the bench is left out). */
export type EoManager = { id: number; name: string; mult: Record<string, number> };

/** Optional extra on the /api/live payload. Each group is absent when its data is missing. `names`
 * (element id -> web name) covers every player with EO of at least 1% in any group sent, so the card
 * can list threats and swings for players outside the manager's fifteen. */
export type LiveEoGroups = { top1k?: EoGroup; overall?: EoGroup; names?: Record<string, string> };

/** The /api/league/eo response for one mini-league the manager belongs to. */
export type LeagueEoResponse = { leagueId: number; group: EoGroup } | { error: string; code?: string };
