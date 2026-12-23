/* Who to buy for an easy run: on each team, the player the model expects to score most over the same
 * gameweeks as the team-fixtures table (sum of his week-by-week projections, so minutes, form and
 * doubles count), leaving out players already in your squad. Turns "BRE have an easy run" into a name
 * and a price. */

export type RunTargetPlayer = { id: number; webName: string; team: string; position: string; price: number; perGameweek: number[] };
export type RunTarget = { team: string; id: number; webName: string; position: string; price: number; total: number };

export function runTargets(pool: RunTargetPlayer[], teams: string[], span: number, owned: ReadonlySet<number> = new Set()): RunTarget[] {
  if (span <= 0) return [];
  const best = new Map<string, RunTarget>();
  for (const p of pool) {
    if (!teams.includes(p.team) || owned.has(p.id) || !Array.isArray(p.perGameweek)) continue;
    const total = p.perGameweek.slice(0, span).reduce((s, x) => s + (Number.isFinite(x) ? x : 0), 0);
    const cur = best.get(p.team);
    if (!cur || total > cur.total) best.set(p.team, { team: p.team, id: p.id, webName: p.webName, position: p.position, price: p.price, total });
  }
  return teams.map((t) => best.get(t)).filter((t): t is RunTarget => !!t && t.total > 0);
}
