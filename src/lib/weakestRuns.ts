/* "Who do I sell first?": your outfield starters with the fewest expected points over the fixture
 * ticker's gameweeks, from the model's own per-gameweek projections (so form, minutes and doubles count,
 * not just the difficulty colours). Goalkeepers are left out: they score fewer points by nature, so a
 * total would always rank them last. */

export type RunRow = { id: number; webName: string; position: string; group: "starter" | "sub"; swappedIn: boolean };
export type WeakRun = { id: number; webName: string; position: string; total: number; perGw: number[] };

export function weakestRuns(rows: RunRow[], xpOf: (row: RunRow) => (number | null)[] | null, n = 3): WeakRun[] {
  const runs: WeakRun[] = [];
  for (const r of rows) {
    if (r.group !== "starter" || r.position === "GKP") continue;
    const xs = xpOf(r);
    if (!xs || xs.length === 0 || xs.every((x) => x == null)) continue;
    const perGw = xs.map((x) => x ?? 0);
    runs.push({ id: r.id, webName: r.webName, position: r.position, total: perGw.reduce((s, x) => s + x, 0), perGw });
  }
  return runs.sort((a, b) => a.total - b.total).slice(0, n);
}
