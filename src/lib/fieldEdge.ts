/* Next gameweek against the Top 1k, before the deadline.
 *
 * Rank moves on points relative to the field, not raw points. A player the Top 1k owns at 60% scores
 * for most of them too, so his 5 xP is worth only 2 against them; one they don't own is worth all 5.
 * With the field's effective ownership (EO, captaincy included) from the last Top 1k snapshot and
 * this week's xP:
 *   edge = Σ over your XI of xP × your multiplier  −  Σ over the field of xP × EO
 * and each player's share of it, xP × (your multiplier − EO), says where it comes from: a "threat"
 * is a player the field owns and you don't (negative), an "edge" one you own and it mostly doesn't.
 *
 * The EO is last week's (the next week's picks are only readable after its deadline): transfers
 * and captaincy shift a little week to week, so the figures are an estimate, and labelled as one.
 * Last week's chips are taken out first (loadFieldNext): a Triple Captain on the most-captained
 * player, and Bench Boosts, inflated the field by ~0.5 xP in GW16.
 *
 * On expected points alone the field is the same for every transfer option, so it can't rank them:
 * ownership changes the risk. Covering a threat makes your week track the field's; a differential
 * makes it swing. So each XI also gets a spread, sd = √Σ (mult − EO)² · var(i), with a player's
 * variance taken as OVERDISPERSION × his xP, and a chance of beating the field's average, Φ(edge / sd). */

/** Real FPL points swing far more than a Poisson count with mean xP: over GW3–GW15 (8,006 player-weeks)
 * the model's mean squared error was 4.48 points² against a mean xP of 1.51, about 3× (2.6–3.0× for the
 * xP 3–7 players who decide a week). Without it the chances read far too sure (95% to beat the average
 * manager when the owner actually beat FPL's average in 13 of 16 weeks, ~81%). With 3 it reads 82%. */
export const OVERDISPERSION = 3;

export type FieldPlayer = {
  id: number;
  webName: string;
  eo: number;
  xp: number;
  /** % of the field captaining him last week (Triple Captains included) */
  capPct?: number;
};

/** What the page hands the app: the snapshot it used, and xP for every player the field holds. */
export type FieldNext = {
  /** the snapshot's gameweek (the field's picks) and the gameweek the xP is for */
  eoGw: number;
  gw: number;
  n: number;
  players: FieldPlayer[];
  /** the field's average transfer cost last week, taken off its side as yours is off yours */
  avgHit?: number;
};

export type EdgeRow = { id: number; webName: string; eo: number; xp: number; mult: number; share: number };

export type FieldEdge = {
  mine: number;
  field: number;
  edge: number;
  /** the spread of (you − field) this week, in points */
  sd: number;
  /** the chance of beating the field's average this week, 0–1 */
  pBeat: number;
  /** most negative first: the field's players you're missing or under-own */
  threats: EdgeRow[];
  /** most positive first: your players the field doesn't have */
  edges: EdgeRow[];
};

/**
 * Your XI against the field. `xpOf` gives a player's xP this gameweek (null when unknown: he then
 * counts zero, as a blank would); `nameOf` his name for players outside the field list.
 */
export function fieldEdge(
  next: FieldNext,
  xi: number[],
  captain: number | null,
  xpOf: (id: number) => number | null,
  nameOf: (id: number) => string,
  hit = 0,
): FieldEdge {
  const rows = new Map<number, EdgeRow>();
  let field = -(next.avgHit ?? 0);
  for (const p of next.players) {
    const eo = p.eo / 100;
    field += eo * p.xp;
    rows.set(p.id, { id: p.id, webName: p.webName, eo: p.eo, xp: p.xp, mult: 0, share: -eo * p.xp });
  }
  let mine = -hit;
  for (const id of xi) {
    const mult = id === captain ? 2 : 1;
    const known = rows.get(id);
    const xp = known?.xp ?? xpOf(id) ?? 0;
    mine += mult * xp;
    if (known) {
      known.mult = mult;
      known.share += mult * known.xp;
    } else {
      rows.set(id, { id, webName: nameOf(id), eo: 0, xp, mult, share: mult * xp });
    }
  }
  const all = [...rows.values()];
  const variance = all.reduce((s, r) => s + (r.mult - r.eo / 100) ** 2 * OVERDISPERSION * Math.max(r.xp, 0), 0);
  const sd = Math.sqrt(variance);
  const edge = mine - field;
  return {
    mine,
    field,
    edge,
    sd,
    pBeat: sd > 0 ? normalCdf(edge / sd) : edge > 0 ? 1 : edge < 0 ? 0 : 0.5,
    threats: all.filter((r) => r.share < -0.05).sort((a, b) => a.share - b.share),
    edges: all.filter((r) => r.share > 0.05).sort((a, b) => b.share - a.share),
  };
}

/** Φ(z), the standard normal CDF (Abramowitz–Stegun 7.1.26 erf, |error| < 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** "+0.9" / "−1.8", one decimal, a real minus sign. */
export function signed(n: number): string {
  // rounded away from zero at the half, the same on both sides (Math.round took −1.75 to −1.7)
  const r = (Math.sign(n) * Math.round(Math.abs(n) * 10)) / 10;
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r).toFixed(1)}`;
}
