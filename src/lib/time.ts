/* Every way the app says "when" or "how long": a deadline countdown, how old
 * a forecast or a live poll is, and a clock time. */

/** A short "Nd Nh" / "Nh Nm" / "Nm" / "deadline passed" countdown string --
 * shared by the Live tab's idle state, the deadline checklist and the banner. */
export function countdown(deadline: string, nowMs: number): string {
  const diffMs = Date.parse(deadline) - nowMs;
  if (diffMs <= 0) return "deadline passed";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** A forecast is rebuilt daily at 03:00 UTC, so anything older than this means
 * the daily job has missed at least one run (the allowance covers a slow run). */
export const STALE_AFTER_HOURS = 36;

export function forecastAgeHours(generatedAt: string, nowMs: number): number | null {
  const built = Date.parse(generatedAt);
  return Number.isFinite(built) ? Math.max(0, (nowMs - built) / 3_600_000) : null;
}

export function describeAge(hours: number): string {
  return hours >= 48 ? `${Math.floor(hours / 24)} days` : `${Math.floor(hours)} hours`;
}

/** "just now" / "3 min ago" / "1h 15m ago", for how fresh live numbers are. */
export function ageText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m ago`;
}

/* Dates and clock times: the app speaks Singapore Time (FPL deadlines are shown in SGT), in
 * one 24-hour en-GB style, through the functions below only. An em dash stands in when there
 * is no valid time. */
const SGT = "Asia/Singapore";

function valid(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A clock time in SGT, like "16:19". */
export function clockTime(iso: string | null): string {
  const d = valid(iso);
  return d ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: SGT }) : "—";
}

/** Day and time in SGT, like "Sat 21:00" (the caller adds "SGT" where it isn't obvious). */
export function sgDayTime(iso: string | null): string {
  const d = valid(iso);
  if (!d) return "—";
  return `${d.toLocaleDateString("en-GB", { weekday: "short", timeZone: SGT })} ${clockTime(iso)}`;
}

/** The calendar day in SGT as days since 1970, so two times can be compared by day. */
function sgDayNumber(ms: number): number {
  const [y, m, d] = new Date(ms).toLocaleDateString("en-CA", { timeZone: SGT }).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** A kickoff short enough for a pitch tag, with the day when it isn't today (SGT):
 * "22:05" today, "Sun 00:30" later this week, "6 Dec 20:00" beyond. Tomorrow is named by its
 * weekday too, as the "still to play" list above the pitch does, so one match never reads as
 * "Tmr 01:30" on a tag and "Sun 01:30" in the list (Nat's screenshot, 19 Dec). */
export function kickoffShort(iso: string | null, nowMs: number): string {
  const d = valid(iso);
  if (!d) return "—";
  const days = sgDayNumber(d.getTime()) - sgDayNumber(nowMs);
  const time = clockTime(iso);
  if (days <= 0) return time;
  if (days < 7) return `${d.toLocaleDateString("en-GB", { weekday: "short", timeZone: SGT })} ${time}`;
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: SGT })} ${time}`;
}

/** Date and time in SGT, like "13 Nov, 11:00 SGT", for when something was built or saved. */
export function sgDateTime(iso: string | null): string {
  const d = valid(iso);
  if (!d) return "—";
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: SGT })}, ${clockTime(iso)} SGT`;
}
