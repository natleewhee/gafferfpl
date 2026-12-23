/* "Who do I sell first?": your outfield starters who fall furthest below a good player at their own
 * position over the fixture ticker's gameweeks, by the model's week-by-week projections (so form,
 * minutes and doubles count, not just the difficulty colours). The bar is the average of the top
 * BENCH_TOP players at each position: defenders score fewer points than midfielders by nature, so a raw
 * total would always name defenders. Goalkeepers are left out (one plays, rarely worth a transfer). */

export const BENCH_TOP = 20;

export type RunRow = { id: number; webName: string; position: string; group: "starter" | "sub"; swappedIn: boolean };
export type WeakRun = { id: number; webName: string; position: string; total: number; bar: number; gap: number };

/** Average xP over the first `span` weeks of the top `top` players at each position. */
export function positionBars(pool: { position: string; perGameweek: number[] }[], span: number, top = BENCH_TOP): Map<string, number> {
  const byPos = new Map<string, number[]>();
  for (const p of pool) {
    if (!Array.isArray(p.perGameweek)) continue;
    const t = p.perGameweek.slice(0, span).reduce((s, x) => s + (Number.isFinite(x) ? x : 0), 0);
    byPos.set(p.position, [...(byPos.get(p.position) ?? []), t]);
  }
  const bars = new Map<string, number>();
  for (const [pos, ts] of byPos) {
    if (ts.length < top) continue;
    const best = ts.sort((a, b) => b - a).slice(0, top);
    bars.set(pos, best.reduce((s, x) => s + x, 0) / best.length);
  }
  return bars;
}

export function weakestRuns(
  rows: RunRow[],
  xpOf: (row: RunRow) => (number | null)[] | null,
  bars: Map<string, number>,
  n = 3,
): WeakRun[] {
  const runs: WeakRun[] = [];
  for (const r of rows) {
    if (r.group !== "starter" || r.position === "GKP") continue;
    const bar = bars.get(r.position);
    const xs = xpOf(r);
    if (bar == null || !xs || xs.length === 0 || xs.every((x) => x == null)) continue;
    const total = xs.reduce<number>((s, x) => s + (x ?? 0), 0);
    runs.push({ id: r.id, webName: r.webName, position: r.position, total, bar, gap: total - bar });
  }
  return runs.sort((a, b) => a.gap - b.gap).slice(0, n);
}
