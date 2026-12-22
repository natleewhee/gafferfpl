import { loadEoKind, type EoKind } from "./eoSnapshot";
import type { FieldNext } from "./fieldEdge";
import type { Forecast } from "./snapshots";

/* Server-side: the Top 1k field for the forecast's gameweek, from the newest Top 1k snapshot before it
 * (normally last week's), with each field player's xP this week from the pool. Built here because the
 * page sends the pool after the first paint; this list is small (~100 players) and the same for
 * every team, guests included. */
export function loadFieldNext(forecast: Forecast, lookBack = 3, kind: EoKind = "top1k"): FieldNext | null {
  const gw = forecast.targetGameweek;
  const pool = new Map((forecast.pool ?? []).map((p) => [p.id, p]));
  for (let eoGw = gw - 1; eoGw >= Math.max(1, gw - lookBack); eoGw--) {
    const snap = loadEoKind(eoGw, kind);
    if (!snap || snap.n <= 0) continue;
    // Take last week's chips out of its EO: a Triple Captain went on the most-captained player
    // (his third multiplier), and Bench Boosts added benched players; scale the rest back to an
    // ordinary week's eleven starters plus one captain, Σ EO = 1,200%.
    const eoMap = new Map(Object.entries(snap.eo).map(([id, v]) => [Number(id), v]));
    const tc = snap.chips?.["3xc"] ?? 0;
    const topCap = Object.entries(snap.captainPct ?? {}).sort((a, b) => b[1] - a[1])[0];
    if (tc > 0 && topCap) {
      const id = Number(topCap[0]);
      eoMap.set(id, Math.max(0, (eoMap.get(id) ?? 0) - tc));
    }
    const total = [...eoMap.values()].reduce((s, v) => s + v, 0);
    const scale = total > 0 ? 1200 / total : 1;
    const players = [...eoMap.entries()]
      .map(([idNum, raw]) => {
        const id = String(idNum);
        const eo = raw * scale;
        const p = pool.get(Number(id));
        const xp = p?.perGameweek?.[0];
        const capPct = snap.captainPct?.[id];
        return p && typeof xp === "number" && Number.isFinite(xp)
          ? { id: p.id, webName: p.webName ?? `#${p.id}`, eo, xp, ...(capPct != null ? { capPct } : {}) }
          : null;
      })
      .filter((x): x is FieldNext["players"][number] => x != null);
    return players.length ? { eoGw, gw, n: snap.n, players, avgHit: snap.avgHit ?? 0 } : null;
  }
  return null;
}
