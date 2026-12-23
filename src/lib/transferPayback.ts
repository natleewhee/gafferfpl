/* Did your transfers pay back? For each gameweek's transfers (worked out from consecutive weekly picks;
 * Wildcard and Free Hit weeks left out, and the week after a Free Hit compared with the squad before it),
 * the points the players brought in scored over that week and the next two, minus what the players sold
 * scored over the same weeks, minus any hit. Raw points, starting or not: it asks whether the swap
 * picked the better player, not whether you started him. Windows overlap when transfers come close. */

export type SquadWeek = { gameweek: number; squad: number[]; chip: string | null; hit: number };
export type PaybackWeek = { gameweek: number; ins: number[]; outs: number[]; inPts: number; outPts: number; hit: number; net: number; weeks: number };
export type TransferPayback = { rows: PaybackWeek[]; net: number; hits: number; better: number; worse: number };

export const WINDOW = 3;

export function transferPayback(weeks: SquadWeek[], pointsIn: (gw: number) => Map<number, number> | null): TransferPayback | null {
  const byGw = new Map(weeks.map((w) => [w.gameweek, w]));
  const rows: PaybackWeek[] = [];
  for (const w of [...weeks].sort((a, b) => a.gameweek - b.gameweek)) {
    if (w.chip === "wildcard" || w.chip === "freehit") continue;
    let prev = byGw.get(w.gameweek - 1);
    if (prev?.chip === "freehit") prev = byGw.get(w.gameweek - 2);
    if (!prev) continue;
    const before = new Set(prev.squad);
    const after = new Set(w.squad);
    const ins = w.squad.filter((id) => !before.has(id));
    const outs = prev.squad.filter((id) => !after.has(id));
    if (ins.length === 0) continue;
    let inPts = 0;
    let outPts = 0;
    let counted = 0;
    for (let g = w.gameweek; g < w.gameweek + WINDOW; g++) {
      const pts = pointsIn(g);
      if (!pts) continue;
      counted++;
      for (const id of ins) inPts += pts.get(id) ?? 0;
      for (const id of outs) outPts += pts.get(id) ?? 0;
    }
    if (counted === 0) continue;
    rows.push({ gameweek: w.gameweek, ins, outs, inPts, outPts, hit: w.hit, net: inPts - outPts - w.hit, weeks: counted });
  }
  if (rows.length === 0) return null;
  return {
    rows,
    net: rows.reduce((s, r) => s + r.net, 0),
    hits: rows.reduce((s, r) => s + r.hit, 0),
    better: rows.filter((r) => r.net > 0).length,
    worse: rows.filter((r) => r.net < 0).length,
  };
}
