/* Which popular players you don't own to list, and in what order, for the group you are comparing with.
 * The server sends a pool of up to 15 candidates (see `pickThreats`); this ranks them by the chosen
 * group's effective ownership (EO) and keeps five. With no group it is the plain-ownership list, as
 * before. Pure, so it is unit-tested without React. */

import type { EoGroup } from "@/lib/eoTypes";
import { THREAT_MIN_OWNED_PCT, type LiveThreat } from "@/lib/liveBlend";

export const THREAT_SHOWN = 5;

/** The group a threat is ranked by: its label and EO map. Null means plain ownership. */
export type ThreatGroup = Pick<EoGroup, "label" | "eo" | "proxy"> | null;

export type RankedThreat = LiveThreat & {
  /** The figure shown for him: the group's EO when it lists him, else his ownership. */
  shownPct: number;
  /** The label that figure belongs to ("Top 1k"), or null when it is plain ownership. */
  shownLabel: string | null;
  /** True when that figure is plain ownership (a proxy group), so the words say "own", not "count". */
  shownIsOwnership: boolean;
};

/** Candidates ordered by the group's EO (biggest first), ties by ownership then id; a player the group
 * does not list falls back to his ownership. At most five. */
export function rankThreatPool(threats: LiveThreat[] | undefined, group: ThreatGroup): RankedThreat[] {
  const pool = threats ?? [];
  if (!group) {
    return pool
      .filter((t) => t.ownedPct >= THREAT_MIN_OWNED_PCT)
      .map((t) => ({ ...t, shownPct: t.ownedPct, shownLabel: null, shownIsOwnership: true }))
      .sort((a, b) => b.ownedPct - a.ownedPct || a.id - b.id)
      .slice(0, THREAT_SHOWN);
  }
  return pool
    .map((t) => {
      const eo = group.eo[String(t.id)];
      const has = typeof eo === "number" && Number.isFinite(eo);
      return { ...t, shownPct: has ? eo : t.ownedPct, shownLabel: has ? group.label : null, shownIsOwnership: !has || group.proxy === true };
    })
    .filter((t) => Number.isFinite(t.shownPct))
    .sort((a, b) => b.shownPct - a.shownPct || b.ownedPct - a.ownedPct || a.id - b.id)
    .slice(0, THREAT_SHOWN);
}
