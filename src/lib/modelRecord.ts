/* The model's track record: each scored gameweek, scripts/score_predictions.py picks a fresh fifteen
 * from the model's frozen projections (position quotas, max 3 per club, no budget: engine/backtest.py), and another from the baseline's (scoring history,
 * form and ICT), takes each best XI by projection and scores it on the real points. No captain, no
 * transfers, no hits, no autosubs: it tests the projections, not anyone's team. Data:
 * data/record/running.json. */

export type RecordEntry = { gameweek: number; modelPoints?: number | null; baselinePoints?: number | null };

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
};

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
