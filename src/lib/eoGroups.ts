import { loadEo } from "./eoSnapshot";
import type { EoGroup, LiveEoGroups } from "./eoTypes";

/* The comparison groups the /api/live payload carries. Each is left out when its data is missing,
 * and nothing here throws: "vs the field" is an extra, never a reason for the Live tab to fail. */

/** Below this, a player is too lightly owned to matter and is left out (keeps the payload small). */
export const OVERALL_MIN_PCT = 0.1;

type BootstrapOwnership = { elements: { id: number; selected_by_percent?: string | number | null }[] };

/** Overall is a proxy: FPL's selected_by_percent is plain ownership (benched players count, the captain
 * does not), not effective ownership. Flagged `proxy: true` so the screen can say so. */
export function overallProxyGroup(bootstrap: BootstrapOwnership, gameweek: number): EoGroup | null {
  const eo: Record<string, number> = {};
  for (const el of bootstrap.elements) {
    const pct = Number(el.selected_by_percent);
    if (Number.isFinite(pct) && pct >= OVERALL_MIN_PCT) eo[String(el.id)] = pct;
  }
  if (Object.keys(eo).length === 0) return null;
  return { id: "overall", label: "Overall", gameweek, n: 0, asOf: null, eo, proxy: true };
}

export function top1kGroup(gameweek: number): EoGroup | null {
  const file = loadEo(gameweek);
  if (!file) return null;
  const group: EoGroup = { id: "top1k", label: "Top 1k", gameweek, n: file.n, asOf: file.asOf, eo: file.eo };
  if (file.captainPct && Object.keys(file.captainPct).length > 0) group.captainPct = file.captainPct;
  if (file.avgHit !== undefined) group.avgHit = file.avgHit;
  return group;
}

/** The groups available for this gameweek, or undefined when there are none. */
export function buildEoGroups(gameweek: number, bootstrap: BootstrapOwnership): LiveEoGroups | undefined {
  const groups: LiveEoGroups = {};
  try {
    const top1k = top1kGroup(gameweek);
    if (top1k) groups.top1k = top1k;
  } catch {
    // leave the group out
  }
  try {
    const overall = overallProxyGroup(bootstrap, gameweek);
    if (overall) groups.overall = overall;
  } catch {
    // leave the group out
  }
  return groups.top1k || groups.overall ? groups : undefined;
}
