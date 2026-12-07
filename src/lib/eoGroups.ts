import { loadEo, loadOverallEo } from "./eoSnapshot";
import type { EoGroup, EoSnapshotFile, LiveEoGroups } from "./eoTypes";

/* The comparison groups the /api/live payload carries. Each is left out when its data is missing,
 * and nothing here throws: "vs the field" is an extra, never a reason for the Live tab to fail. */

/** Below this, a player is too lightly owned to matter and is left out (keeps the payload small). */
export const OVERALL_MIN_PCT = 0.1;

type BootstrapOwnership = { elements: { id: number; web_name?: string; selected_by_percent?: string | number | null }[] };

/** Players need at least this EO (in some group) to have their name sent along. */
export const NAME_MIN_EO = 1;

/** Web names for every player with EO >= NAME_MIN_EO in any of the groups. */
export function namesFor(bootstrap: BootstrapOwnership, groups: (EoGroup | undefined)[]): Record<string, string> {
  const wanted = new Set<string>();
  for (const g of groups) for (const [id, eo] of Object.entries(g?.eo ?? {})) if (eo >= NAME_MIN_EO) wanted.add(id);
  const out: Record<string, string> = {};
  for (const el of bootstrap.elements) if (el.web_name && wanted.has(String(el.id))) out[String(el.id)] = el.web_name;
  return out;
}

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

/** Overall from the random sample file (real EO, `n` managers); null when there is no usable sample. */
export function overallSampleGroup(gameweek: number): EoGroup | null {
  const file = loadOverallEo(gameweek);
  if (!file || file.n <= 0) return null;
  return groupFromFile("overall", "Overall", gameweek, file);
}

export function top1kGroup(gameweek: number): EoGroup | null {
  const file = loadEo(gameweek);
  if (!file) return null;
  return groupFromFile("top1k", "Top 1k", gameweek, file);
}

function groupFromFile(id: "top1k" | "overall", label: string, gameweek: number, file: EoSnapshotFile): EoGroup {
  const group: EoGroup = { id, label, gameweek, n: file.n, asOf: file.asOf, eo: file.eo };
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
    const overall = overallSampleGroup(gameweek);
    if (overall) groups.overall = overall;
  } catch {
    // fall back to the proxy below
  }
  if (!groups.overall) {
    try {
      const proxy = overallProxyGroup(bootstrap, gameweek);
      if (proxy) groups.overall = proxy;
    } catch {
      // leave the group out
    }
  }
  if (!groups.top1k && !groups.overall) return undefined;
  try {
    groups.names = namesFor(bootstrap, [groups.top1k, groups.overall]);
  } catch {
    // names are a nicety: the card falls back to the manager's own players
  }
  return groups;
}
