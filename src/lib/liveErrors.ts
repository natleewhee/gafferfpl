import { FplHttpError, FplUpdatingError } from "./fplApi";

/* Plain words for why the Live tab or the recap could not load. The routes put a `code` on error
 * responses; the screens turn it into a sentence here. Nothing on screen should show an FPL path,
 * a status code or a raw message. Pure, so it is unit-tested. */

export type LiveErrorCode = "fpl_refused" | "no_picks" | "fpl_down" | "no_snapshot" | "fpl_updating";

const CODES: readonly string[] = ["fpl_refused", "no_picks", "fpl_down", "no_snapshot", "fpl_updating"];

export function isLiveErrorCode(x: unknown): x is LiveErrorCode {
  return typeof x === "string" && CODES.includes(x);
}

/** Which code a failure from the FPL helper deserves. Anything unrecognised counts as FPL being down. */
export function liveErrorCode(err: unknown): LiveErrorCode {
  if (err instanceof FplUpdatingError) return "fpl_updating";
  if (err instanceof FplHttpError) {
    if (err.status === 403 || err.status === 429) return "fpl_refused";
    if (err.status === 404 && /\/picks\//.test(err.path)) return "no_picks";
    return "fpl_down";
  }
  return "fpl_down";
}

/** The code for an error response, read on the client: the route's own `code`, else a guess from the HTTP status. */
export function codeFromResponse(status: number, body: unknown): LiveErrorCode | null {
  const code = (body as { code?: unknown } | null)?.code;
  if (isLiveErrorCode(code)) return code;
  if (status === 403 || status === 429) return "fpl_refused";
  if (status >= 500) return "fpl_down";
  return null;
}

const FULL: Record<LiveErrorCode, string> = {
  fpl_refused: "FPL is turning requests away for a moment. Try again in a minute.",
  no_picks: "FPL has no picks for this team yet. A brand-new team shows up once its first gameweek is under way.",
  fpl_down: "FPL isn't answering right now. Try again soon.",
  no_snapshot: "The forecast for this gameweek isn't ready yet. Try again later.",
  fpl_updating: "FPL is updating for the new season. Live data comes back when it's done.",
};

const SHORT: Record<LiveErrorCode, string> = {
  fpl_refused: "FPL is busy",
  no_picks: "no picks yet",
  fpl_down: "FPL isn't answering",
  no_snapshot: "forecast not ready",
  fpl_updating: "FPL is updating",
};

export const GENERIC_LIVE_ERROR = "Something went wrong loading this. Try again.";

/** A full sentence for the error panel. Unknown or missing codes get a generic message. */
export function plainLiveError(code: string | null | undefined): string {
  return isLiveErrorCode(code) ? FULL[code] : GENERIC_LIVE_ERROR;
}

/** A few words for the one-line status ("Live data unavailable (FPL is busy), ..."); "" for unknown codes. */
export function shortLiveError(code: string | null | undefined): string {
  return isLiveErrorCode(code) ? SHORT[code] : "";
}

/** The `{ status, body }` a live or recap route returns for a failure: the usual body plus `code`. */
export function liveFailureBody(err: unknown, upstream: { status: number; body: { error: string; updating?: true } }) {
  return { status: upstream.status, body: { ...upstream.body, code: liveErrorCode(err) } };
}

/** Thrown inside a screen's fetch routine so its catch can tell a coded failure from anything else. */
export class LiveLoadError extends Error {
  readonly code: LiveErrorCode | "unknown";
  /** What the server said, for the problem report only; never shown on screen. */
  readonly detail: string;
  constructor(code: LiveErrorCode | "unknown", detail = "") {
    super(code);
    this.detail = detail;
    this.name = "LiveLoadError";
    this.code = code;
  }
}

/** The line the problem report keeps for a failed load: the code, plus the server's own words if it gave any. */
export function loadErrorLogText(err: unknown): string {
  if (err instanceof LiveLoadError) return err.detail ? `${err.code}: ${err.detail}` : err.code;
  return err instanceof Error ? err.message : "unknown error";
}

/** The server's error text, or the HTTP status, as a log detail. */
export function responseDetail(status: number, body: unknown): string {
  const e = (body as { error?: unknown } | null)?.error;
  return typeof e === "string" && e ? e : `HTTP ${status}`;
}
