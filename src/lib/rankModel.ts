/** Where a gameweek's score leaves your overall rank.
 *
 * FPL doesn't publish the live spread of scores, so this is fitted on real seasons: 19 teams ranked
 * from the top 60k to 10 million, GW4-18 of 2026-27. Your rank moves from where it stood before the
 * week, by how far you finish from the average; the better your rank, the further above average you
 * have to be just to keep it; and a week moves everyone less as the season's points add up.
 *
 *   change in logit(rank / players) = (A x (points - average) + B + C x logit(rank before / players)) / gameweek
 *
 * Tested on teams left out of the fit, GW6-18: off by 9% on average (median 3%). Fitting one
 * manager's rank to single-week scores, as the app did before, was off by 52% (median 22%). */
const A = -0.2057;
const B = -0.4404;
const C = -0.8969;
/** Players in the game when the fit was made (1 Jan 2027); only used when FPL's own count is missing. */
export const DEFAULT_PLAYERS = 11_500_000;
/** Not fitted on earlier weeks, when ranks still jump about. */
export const RANK_MODEL_FROM_GW = 4;

const logit = (p: number) => Math.log(p / (1 - p));
const share = (rank: number, players: number) => Math.min(Math.max(rank / players, 1e-7), 1 - 1e-7);

/** Overall rank after scoring `delta` more than the gameweek average (net of hits), from `rankBefore`. */
export function rankAfter(rankBefore: number, delta: number, gameweek: number, players = DEFAULT_PLAYERS): number {
  const before = logit(share(rankBefore, players));
  const after = before + (A * delta + B + C * before) / gameweek;
  return Math.max(1, Math.round(players / (1 + Math.exp(-after))));
}

/** Points above the gameweek average that keep a manager at `rankBefore`. */
export function holdMargin(rankBefore: number, players = DEFAULT_PLAYERS): number {
  return -(B + C * logit(share(rankBefore, players))) / A;
}
