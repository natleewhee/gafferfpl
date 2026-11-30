/* "Report a problem": the details someone needs to reproduce what a friend saw,
 * as plain text they copy and paste to whoever sent them the app (Nat asked for
 * clipboard over a GitHub issue or email, 22 Nov). Pure, so it is unit-tested;
 * the caller reads the browser bits and passes them in. Nothing is sent
 * anywhere: it only lands on the friend's own clipboard. */

import { recentErrors, type LoggedError } from "./errorLog";

export type ReportContext = {
  teamId: string;
  /** "Team · Now", "Scenarios", ... -- whatever was on screen. */
  view: string;
  targetGameweek?: number | null;
  basedOnGameweek?: number | null;
  /** When the forecast on screen was built (ISO). */
  forecastBuiltAt?: string | null;
  build?: string | null;
  url: string;
  userAgent: string;
  viewport: { width: number; height: number; dpr: number };
  pitch?: string | null;
  /** The 3D pitch's measured frame times on this device (frameBudget.ts), if it has drawn enough. */
  frames?: { frames: number; medianMs: number; slow: boolean } | null;
  now: Date;
  /** The last errors this tab saw, newest first. Left out, the in-memory log (errorLog.ts) is read. */
  errors?: LoggedError[];
};

const REPORT_MESSAGE_MAX = 140;

/** "22 Nov 18:05" in Singapore time, the clock the app's users read. */
export function sgtStamp(ms: number): string {
  const d = new Date(ms + 8 * 3_600_000);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${mon} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

function errorLines(errors: LoggedError[]): string[] {
  if (!errors.length) return [];
  return [
    "",
    "Recent errors (newest first, SGT):",
    ...errors.map((e) => {
      const msg = e.message.length > REPORT_MESSAGE_MAX ? `${e.message.slice(0, REPORT_MESSAGE_MAX - 1)}…` : e.message;
      return `- ${sgtStamp(e.at)} ${e.source}: ${msg}`;
    }),
  ];
}

/** Keeps the report short: the browser and OS names, not the whole UA string. */
export function shortDevice(userAgent: string): string {
  const os = /Android [\d.]+/.exec(userAgent)?.[0] ?? /iPhone OS [\d_]+/.exec(userAgent)?.[0]?.replace(/_/g, ".") ??
    /Mac OS X [\d_]+/.exec(userAgent)?.[0]?.replace(/_/g, ".") ?? /Windows NT [\d.]+/.exec(userAgent)?.[0] ?? "unknown OS";
  const browser = /(?:CriOS|Chrome)\/\d+/.exec(userAgent)?.[0] ?? /Firefox\/\d+/.exec(userAgent)?.[0] ??
    /Version\/[\d.]+ (?:Mobile\/\S+ )?Safari/.exec(userAgent)?.[0]?.replace(/ Mobile\/\S+/, "") ?? "unknown browser";
  return `${os}, ${browser}`;
}

export function problemReport(c: ReportContext, note = ""): string {
  const gw = c.targetGameweek ? `GW${c.targetGameweek}${c.basedOnGameweek ? ` (from GW${c.basedOnGameweek} squad)` : ""}` : "no forecast loaded";
  const lines = [
    "GafferFPL problem report",
    note.trim() ? `What happened: ${note.trim()}` : "What happened: (write it here)",
    "",
    `Team ID: ${c.teamId || "none"}`,
    `Screen: ${c.view}`,
    `Forecast: ${gw}${c.forecastBuiltAt ? `, built ${c.forecastBuiltAt}` : ""}`,
    `Build: ${c.build ?? "unknown"}`,
    `Device: ${shortDevice(c.userAgent)}, ${c.viewport.width}x${c.viewport.height} @${c.viewport.dpr}x${c.pitch ? `, pitch ${c.pitch}` : ""}`,
    ...(c.frames ? [`3D frames: median ${c.frames.medianMs} ms over ${c.frames.frames}${c.frames.slow ? " (too slow, switched to 2D)" : ""}`] : []),
    `Time: ${c.now.toISOString()}`,
    `Page: ${c.url}`,
    ...errorLines(c.errors ?? recentErrors()),
  ];
  return lines.join("\n");
}
