/* The last few errors this tab saw, kept in memory only so "Report a problem" can include them.
 * Never stored (no localStorage, no cookie), never sent anywhere: a reload empties it, and the
 * only way out is the friend copying their own report. Plain module state, so it is per tab. */

export type LoggedError = { at: number; source: string; message: string };

/** How many errors are kept; the oldest drops first. */
export const ERROR_LOG_MAX = 5;
/** A message is cut to this many characters when recorded. */
export const ERROR_MESSAGE_MAX = 200;

const log: LoggedError[] = [];

/** Notes an error. `source` is the screen or call ("live", "recap", "scenarios", "forecast").
 * The same error repeating straight away (a failing 60 s poll) refreshes the newest entry's time
 * instead of filling the log with copies. */
export function recordError(source: string, message: string, now: number = Date.now()): void {
  const text = message.replace(/\s+/g, " ").trim().slice(0, ERROR_MESSAGE_MAX);
  const newest = log[log.length - 1];
  if (newest && newest.source === source && newest.message === text) {
    newest.at = now;
    return;
  }
  log.push({ at: now, source, message: text });
  while (log.length > ERROR_LOG_MAX) log.shift();
}

/** The kept errors, NEWEST FIRST (at most 5). Returns copies, so callers cannot change the log. */
export function recentErrors(): { at: number; source: string; message: string }[] {
  return log.map((e) => ({ ...e })).reverse();
}

/** Test hook. */
export function clearErrors(): void {
  log.length = 0;
}
