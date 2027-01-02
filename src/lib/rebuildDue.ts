/* Whether a visit should start a forecast rebuild. GitHub runs the scheduled check
 * (scripts/rebuild_due.py) hours apart, so opening the app asks too. Same limits as that script;
 * tests/unit/rebuildDue.test.ts keeps the two in step. Pure: the page asks it first, so most visits
 * send nothing, and the server asks again before it starts a run. */
import type { RebuildRun } from "./transferStatus";

const HOUR = 3_600_000;
/** FPL is down for up to about an hour after a deadline; the new squads are public after that. */
export const AFTER_DEADLINE_MS = 1.25 * HOUR;
/** [time left to the deadline, oldest forecast allowed], nearest first */
export const BEFORE_DEADLINE_MS: readonly (readonly [number, number])[] = [
  [4 * HOUR, 3 * HOUR],
  [24 * HOUR, 6 * HOUR],
];
export const OTHERWISE_MS = 22 * HOUR;
export const RETRY_AFTER_MS = 6 * HOUR;
/** A finished rebuild takes a few minutes to reach the site; until then the old forecast is still served. */
const DEPLOYING_MS = HOUR;

/** `deadline` is the one of the gameweek the forecast is for. */
export function rebuildDue(now: number, builtAt: string, deadline: string | null | undefined): boolean {
  const age = now - Date.parse(builtAt);
  if (!Number.isFinite(age)) return false;
  const left = deadline ? Date.parse(deadline) - now : NaN;
  if (left <= 0) return -left >= AFTER_DEADLINE_MS || age >= OTHERWISE_MS;
  for (const [near, oldest] of BEFORE_DEADLINE_MS) if (left <= near) return age >= oldest;
  return age >= OTHERWISE_MS;
}

/** Why a due rebuild should wait: one is going, just finished (its site is still deploying), or just failed. */
export function rebuildBlocked(now: number, run: RebuildRun): boolean {
  if (run.status === "queued" || run.status === "running") return true;
  const since = now - Date.parse(run.finishedAt ?? run.startedAt ?? "");
  return since < (run.status === "failed" ? RETRY_AFTER_MS : DEPLOYING_MS);
}
