/* How often the Live tab asks for fresh numbers while polls keep failing. A healthy poll is every
 * 60 s. After 3 failures in a row it slows to every 2 min (for two polls), then to every 5 min,
 * so a phone does not hammer a struggling server or burn data. A success, or the page becoming
 * visible again, starts it over. Pure, so it is unit-tested without a clock. */

export const POLL_BASE_MS = 60_000;
export const POLL_SLOW_MS = 120_000;
export const POLL_SLOWEST_MS = 300_000;
/** Failures in a row before the first slowdown. */
export const SLOW_AFTER = 3;
/** Failures in a row before the second slowdown. */
export const SLOWEST_AFTER = 5;

export function pollDelayMs(failuresInARow: number): number {
  if (failuresInARow >= SLOWEST_AFTER) return POLL_SLOWEST_MS;
  if (failuresInARow >= SLOW_AFTER) return POLL_SLOW_MS;
  return POLL_BASE_MS;
}

/** The poll timer fires every 60 s; this says whether this firing should actually poll. A little
 * slack stops timer drift from skipping a whole extra minute. */
export function duePoll(failuresInARow: number, sinceLastAttemptMs: number, slackMs = 5_000): boolean {
  return sinceLastAttemptMs >= pollDelayMs(failuresInARow) - slackMs;
}
