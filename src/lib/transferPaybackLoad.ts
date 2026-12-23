import fs from "fs";
import path from "path";
import { transferPayback, type SquadWeek, type TransferPayback } from "./transferPayback";

/** Server-side, the app's own team only (the only one whose weekly picks are kept). Paths resolve from
 * the working directory on each call so tests can point them at a temp copy. */
export function loadTransferPayback(teamId: string): TransferPayback | null {
  const data = path.join(process.cwd(), "data");
  try {
    const weeks: SquadWeek[] = [];
    for (const f of fs.readdirSync(path.join(data, `picks-${teamId}`))) {
      const gw = Number(/^gw(\d+)\.json$/.exec(f)?.[1]);
      if (!gw) continue;
      try {
        const p = JSON.parse(fs.readFileSync(path.join(data, `picks-${teamId}`, f), "utf8"));
        if (!Array.isArray(p?.picks)) continue;
        weeks.push({
          gameweek: gw,
          squad: p.picks.map((x: { element: number }) => x.element),
          chip: typeof p.active_chip === "string" ? p.active_chip : null,
          hit: Number(p.entry_history?.event_transfers_cost) || 0,
        });
      } catch {
        // an unreadable week is skipped
      }
    }
    const cache = new Map<number, Map<number, number> | null>();
    const pointsIn = (gw: number) => {
      if (!cache.has(gw)) {
        try {
          const live = JSON.parse(fs.readFileSync(path.join(data, "event-live", `gw${gw}.json`), "utf8"));
          cache.set(gw, new Map((live.elements as { id: number; stats: { total_points?: number } }[]).map((e) => [e.id, e.stats.total_points ?? 0])));
        } catch {
          cache.set(gw, null);
        }
      }
      return cache.get(gw)!;
    };
    return transferPayback(weeks, pointsIn);
  } catch {
    return null;
  }
}
