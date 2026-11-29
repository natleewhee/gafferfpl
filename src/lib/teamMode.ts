import { MATCH_WINDOW_TAIL_MS } from "./liveBlend";

export type TeamMode = "now" | "next";

/** True while the gameweek whose last match kicks off at `lastKickoff` may still be being played:
 * until that kickoff plus the same tail the live tracker uses for a match (2.5 hours). */
export function weekStillPlaying(lastKickoff: string | null | undefined, nowMs: number): boolean {
  const ko = lastKickoff ? Date.parse(lastKickoff) : NaN;
  return Number.isFinite(ko) && nowMs <= ko + MATCH_WINDOW_TAIL_MS;
}

/** Which half of the Team tab opens. `?tab=live` / `?tab=squad` (old links) pick it. Otherwise
 * Now once next week's deadline has passed, and Now while this week's games are still to be
 * played or finished (Nat, 30 Nov: "only show next week if all the games are over"). Next once
 * they are all over and next week's deadline is still ahead. `liveWeekLastKickoff` is the last
 * kickoff of the week before next week's. */
export function initialTeamMode(
  search: string,
  deadline: string | null | undefined,
  nowMs: number,
  liveWeekLastKickoff?: string | null,
): TeamMode {
  const tab = new URLSearchParams(search).get("tab");
  if (tab === "live") return "now";
  if (tab === "squad") return "next";
  const deadlineMs = deadline ? Date.parse(deadline) : NaN;
  if (!(Number.isFinite(deadlineMs) && nowMs < deadlineMs)) return "now";
  return weekStillPlaying(liveWeekLastKickoff, nowMs) ? "now" : "next";
}

/** Whether a URL picks the half itself, so nothing should move it. */
export function urlPicksHalf(search: string): boolean {
  const tab = new URLSearchParams(search).get("tab");
  return tab === "live" || tab === "squad";
}
