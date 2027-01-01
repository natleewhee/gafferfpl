/* The model's track record: each scored gameweek, scripts/score_predictions.py picks a fresh fifteen
 * from the model's frozen projections (position quotas, max 3 per club, no budget: engine/backtest.py), and another from the baseline's (scoring history,
 * form and ICT), takes each best XI by projection and scores it on the real points. No captain, no
 * transfers, no hits, no autosubs: it tests the projections, not anyone's team. Data:
 * data/record/running.json. */

export type RecordEntry = {
  gameweek: number;
  modelPoints?: number | null;
  baselinePoints?: number | null;
  /** the same pick from FPL's own frozen projection (ep_next); only on weeks it was frozen */
  fplPoints?: number | null;
};

/** The model against FPL's own projection, on the weeks both were frozen before the deadline. */
export type VsFpl = { weeks: number; perGw: number; wins: number; se: number | null };

export type ModelRecord = {
  weeks: { gameweek: number; model: number; baseline: number; delta: number }[];
  modelTotal: number;
  baselineTotal: number;
  /** mean model − baseline per scored week */
  perGw: number;
  /** weeks the model's XI outscored the baseline's (ties are not wins) */
  wins: number;
  ties: number;
  /** standard error of perGw (sample sd / √n); null with fewer than 2 weeks */
  se: number | null;
  /** where the projections run hot or cold, by position (see positionBias); absent when not computed */
  bias?: PositionBias[];
  /** null until a week has FPL's projection frozen beside the model's */
  vsFpl: VsFpl | null;
};

export function vsFpl(entries: RecordEntry[]): VsFpl | null {
  const d = entries
    .filter((e) => typeof e.modelPoints === "number" && typeof e.fplPoints === "number")
    .map((e) => (e.modelPoints as number) - (e.fplPoints as number));
  if (d.length === 0) return null;
  const n = d.length;
  const perGw = d.reduce((s, x) => s + x, 0) / n;
  const se = n > 1 ? Math.sqrt(d.reduce((s, x) => s + (x - perGw) ** 2, 0) / (n - 1) / n) : null;
  return { weeks: n, perGw, wins: d.filter((x) => x > 0).length, se };
}

export function modelRecord(entries: RecordEntry[]): ModelRecord | null {
  const weeks = entries
    .filter(
      (e): e is { gameweek: number; modelPoints: number; baselinePoints: number } =>
        typeof e.modelPoints === "number" && typeof e.baselinePoints === "number",
    )
    .map((e) => ({ gameweek: e.gameweek, model: e.modelPoints, baseline: e.baselinePoints, delta: e.modelPoints - e.baselinePoints }))
    .sort((a, b) => a.gameweek - b.gameweek);
  if (weeks.length === 0) return null;
  const n = weeks.length;
  const modelTotal = weeks.reduce((s, w) => s + w.model, 0);
  const baselineTotal = weeks.reduce((s, w) => s + w.baseline, 0);
  const perGw = (modelTotal - baselineTotal) / n;
  const variance = n > 1 ? weeks.reduce((s, w) => s + (w.delta - perGw) ** 2, 0) / (n - 1) : null;
  return {
    weeks,
    modelTotal,
    baselineTotal,
    perGw,
    wins: weeks.filter((w) => w.delta > 0).length,
    ties: weeks.filter((w) => w.delta === 0).length,
    se: variance == null ? null : Math.sqrt(variance / n),
    vsFpl: vsFpl(entries),
  };
}

/** How much to trust the edge, in words, from how many standard errors it sits from zero. */
export function recordVerdict(r: ModelRecord): string {
  if (r.se == null || r.weeks.length < 4) return "Too few weeks to judge yet.";
  if (r.se === 0) return r.perGw > 0 ? "Ahead every week by the same margin." : r.perGw < 0 ? "Behind the baseline every week." : "No edge.";
  const z = r.perGw / r.se;
  if (z >= 2) return `Ahead by about ${z.toFixed(1)} standard errors: probably better than the baseline, but ${r.weeks.length} weeks is a small sample.`;
  if (z >= 1) return `Ahead by about ${z.toFixed(1)} standard errors: leaning ahead, could still be noise.`;
  if (z > -1) return "Within noise of the baseline so far.";
  return `About ${Math.abs(z).toFixed(1)} standard errors below zero: the baseline has done better.`;
}

/* Where the projections run hot or cold: for regular starters, the mean of actual minus projected
 * points per player-gameweek, by position, from the frozen pre-deadline forecasts (data/predictions) and
 * the real points (data/event-live). Negative = the model expected more than came. "Regular" means he
 * played BIAS_MIN_MINUTES+ the gameweek before: chosen without looking at the projection, because picking
 * players by a high projection makes high projections look over-optimistic by construction. The
 * standard error treats every player-gameweek as independent; the same players repeat, so it is rough. */

export const BIAS_MIN_MINUTES = 60;
export const POSITIONS = ["GKP", "DEF", "MID", "FWD"] as const;

export type PositionBias = { position: string; n: number; projected: number; actual: number; bias: number; se: number };

export function positionBias(rows: { position: string; projected: number; actual: number; regular: boolean }[]): PositionBias[] {
  const out: PositionBias[] = [];
  for (const pos of POSITIONS) {
    const r = rows.filter((x) => x.position === pos && x.regular);
    if (r.length < 30) continue;
    const n = r.length;
    const d = r.map((x) => x.actual - x.projected);
    const bias = d.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(d.reduce((s, x) => s + (x - bias) ** 2, 0) / (n - 1));
    out.push({
      position: pos,
      n,
      projected: r.reduce((s, x) => s + x.projected, 0) / n,
      actual: r.reduce((s, x) => s + x.actual, 0) / n,
      bias,
      se: sd / Math.sqrt(n),
    });
  }
  return out;
}
