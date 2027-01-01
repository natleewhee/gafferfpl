/** Plain-language messages for a guest's /api/forecast lookup, each with a next step.
 * The server's own error text is for logs and debugging; this is what a person typing a
 * team ID for the first time reads. Kept free of React so it can be unit-tested. */

/** FPL team IDs are positive integers; 9 digits is far beyond any real one and stops
 * a pasted phone number or URL from being sent. */
export const TEAM_ID_PATTERN = /^[1-9][0-9]{0,8}$/;

export function isValidTeamIdInput(raw: string): boolean {
  return TEAM_ID_PATTERN.test(raw);
}

const looksLikeLink = (raw: string) => /:\/\/|www\.|premierleague\.com/i.test(raw);

/** What a person typed or pasted, reduced to a candidate ID: the number after /entry/ if an
 * FPL page address was pasted (or ?team= in a GafferFPL link), otherwise just the digits (spaces
 * and letters dropped). Any other link gives nothing: the number in a league's address is not a team. */
export function cleanTeamIdInput(raw: string): string {
  const fromUrl = /entry\/(\d+)|[?&]team=(\d+)/.exec(raw);
  if (fromUrl) return fromUrl[1] ?? fromUrl[2];
  if (looksLikeLink(raw)) return "";
  return raw.replace(/[^0-9]/g, "");
}

export const INVALID_TEAM_ID_MESSAGE =
  "A team ID is 1 to 9 digits, with no leading zero. It's the number after /entry/ in your FPL page address.";

export const LINK_WITHOUT_ID_MESSAGE =
  "That link has no team ID in it. On the FPL website, open Points and copy that page's address.";

/** Why something typed or pasted left the field empty, or "" when it didn't. */
export function rejectedInputHint(raw: string): string {
  if (!raw.trim() || cleanTeamIdInput(raw)) return "";
  return looksLikeLink(raw) ? LINK_WITHOUT_ID_MESSAGE : INVALID_TEAM_ID_MESSAGE;
}

/** Shown after a guest forecast has been loading for a few seconds (cold start). */
export const SLOW_LOAD_NOTE = "Building your forecast, about 10 seconds the first time.";

/** After how long the slow-load note appears. */
export const SLOW_LOAD_AFTER_MS = 3000;

export const TIMEOUT_MESSAGE =
  "This is taking too long. Try again in a minute; the first request after a quiet spell is the slowest.";

/** The client gives up a little after the function's own limit (maxDuration 30 in vercel.json). */
export const CLIENT_TIMEOUT_MS = 35_000;

/** A 429 from api/forecast.py (engine/ratelimit.py) or the platform's firewall. */
export const RATE_LIMITED_MESSAGE =
  "Too many team lookups from your connection. Wait a few minutes, then try again.";

/** api/forecast.py's 503 with `fplRefused`: FPL itself turned our server away. */
export const FPL_REFUSED_MESSAGE =
  "FPL is refusing requests from our server right now. Try again in a few minutes.";

export const NETWORK_MESSAGE = "Couldn't reach the server. Check your connection and try again.";

/** `fromApp` is true when the body was JSON with an `error` field, i.e. our own function
 * answered; a 404 without that is the platform's, not "no such team". `fplRefused` is the
 * body's flag for an upstream FPL 403 or 429. */
export function forecastErrorMessage(status: number, teamId: string, fromApp = true, fplRefused = false): string {
  if (fplRefused) return FPL_REFUSED_MESSAGE;
  switch (status) {
    case 400:
      return INVALID_TEAM_ID_MESSAGE;
    case 500:
    case 504:
      return TIMEOUT_MESSAGE;
    case 404:
      if (!fromApp) break;
      return `FPL has no team with ID ${teamId}. Check the number in your FPL page address and try again.`;
    case 422:
      return `Team ${teamId} has no squad recorded for the last finished gameweek yet. That's usual for a team that joined after it. Check back once the next gameweek finishes.`;
    case 429:
      return RATE_LIMITED_MESSAGE;
    case 503:
      return "The first gameweek hasn't finished yet, or the app is updating. Try again later.";
    default:
      break;
  }
  return "Couldn't get your forecast from FPL just now. Try again in a minute.";
}
