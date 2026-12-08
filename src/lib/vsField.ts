/* Words and choices for the Live tab's "Vs the field" card: signed per cents, the one-line
 * comparison, which group is shown, and the names and kickoff text for the players listed.
 * Pure, so it is unit-tested without React. The maths are in importance.ts. */

import type { EoGroup, EoGroupId, LiveEoGroups } from "@/lib/eoTypes";
import type { LivePayload } from "@/lib/liveBlend";
import { kickoffShort } from "@/lib/time";

export const GROUP_STORAGE_KEY = "gafferfpl:vsFieldGroup";

/** The order the switch shows its options in. */
export const GROUP_ORDER: EoGroupId[] = ["top1k", "overall", "league"];

export const GROUP_LABEL: Record<EoGroupId, string> = { top1k: "Top 1k", overall: "Overall", league: "League" };

/** "+150%", "−95%" (a true minus sign), "0%". Rounded to whole per cents. */
export function signedPct(n: number): string {
  const r = Math.round(n);
  if (r === 0) return "0%";
  return `${r > 0 ? "+" : "−"}${Math.abs(r)}%`;
}

/** Points with a true minus sign, one decimal: "+4.0", "−3.8". Under half a tenth reads "0.0". */
export function signedPts(n: number, digits = 1): string {
  const s = Math.abs(n).toFixed(digits);
  if (Number(s) === 0) return (0).toFixed(digits);
  return `${n > 0 ? "+" : "−"}${s}`;
}

/** The groups that have data, in switch order. The league only appears once its numbers have loaded. */
export function availableGroups(eoGroups: LiveEoGroups | undefined, league?: EoGroup | null): EoGroup[] {
  const out: EoGroup[] = [];
  if (eoGroups?.top1k) out.push(eoGroups.top1k);
  if (eoGroups?.overall) out.push(eoGroups.overall);
  if (league) out.push(league);
  return out;
}

/** The saved choice if it is still on offer; otherwise the first group there is (Top 1k when present). */
export function chooseGroup(saved: string | null, available: EoGroupId[]): EoGroupId | null {
  if (saved && (available as string[]).includes(saved)) return saved as EoGroupId;
  return available[0] ?? null;
}

/** "You 52 · Top 1k 47.3 · Overall 41.0": my live points (net of hit) beside each group's live average. */
export function vsLine(me: number, groups: { label: string; average: number }[]): string {
  return [`You ${Math.round(me)}`, ...groups.map((g) => `${g.label} ${g.average.toFixed(1)}`)].join(" · ");
}

/** How a group reads inside a sentence: "the Top 1k", "everyone", or a league by its own name (a league
 * called "The Office" must not become "the The Office"). */
export function groupNoun(id: EoGroupId, label: string): string {
  if (id === "top1k") return "the Top 1k";
  if (id === "overall") return "everyone";
  return label;
}

/** The card's headline: my live points against the chosen group's average, as a signed figure and a
 * plain sentence. "+20.2" / "pts ahead of the Top 1k average"; level within half a tenth reads "level with". */
export function vsDelta(me: number, average: number, id: EoGroupId, label: string): { value: string; text: string; sign: 1 | 0 | -1 } {
  const d = me - average;
  const value = signedPts(d);
  const avg = id === "league" ? `the average in ${label}` : id === "overall" ? "the overall average" : `the ${label} average`;
  if (Number(value) === 0) return { value: "0.0", text: `level with ${avg}`, sign: 0 };
  return d > 0 ? { value, text: `pts ahead of ${avg}`, sign: 1 } : { value, text: `pts behind ${avg}`, sign: -1 };
}

/** Names of the players the card can list: the names sent with the comparison groups (every player with
 * EO of at least 1% in a group), a group's own `names` if it has them, the payload's threats and my squad. */
export function nameMap(payload: LivePayload, group?: (EoGroup & { names?: Record<string, string> }) | null): Record<number, string> {
  const out: Record<number, string> = {};
  for (const [k, v] of Object.entries(payload.eoGroups?.names ?? {})) out[Number(k)] = v;
  for (const [k, v] of Object.entries(group?.names ?? {})) out[Number(k)] = v;
  for (const t of payload.threats ?? []) out[t.id] = t.webName;
  for (const s of payload.squad) out[s.id] = s.webName;
  return out;
}

/** When a player I don't have still matters: "plays 23:30", "playing now", "full time". Null when nothing is known. */
export function playsText(payload: LivePayload, id: number, nowMs: number): string | null {
  const live = payload.liveByElement[id];
  if (live?.fixtureFinished) return "full time";
  if (live?.fixtureStarted) return "playing now";
  const kickoff = payload.threats?.find((t) => t.id === id)?.kickoffTime ?? payload.squad.find((s) => s.id === id)?.kickoffTime ?? null;
  return kickoff ? `plays ${kickoffShort(kickoff, nowMs)}` : null;
}
