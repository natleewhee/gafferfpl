import type { Forecast } from "./snapshots";
import { availabilityFlag } from "./availability";
import { benchOrderFix, type BenchPlayer } from "./benchOrder";

/** The bench problem worth acting on before the deadline, in one sentence, or null when there is none:
 * a benched player the model starts (moving him up the bench would be the wrong advice), else
 * a stronger sub behind a weaker one in your own order (last week's, which FPL carries over), else a
 * doubtful starter whose likely first sub is a doubt too. The second is a proxy, not an autosub replay. */
export function benchAdvice(forecast: Pick<Forecast, "squad" | "upcoming" | "targetGameweek">): string | null {
  const byId = new Map(forecast.squad.players.map((p) => [p.id, p]));
  const week = forecast.upcoming.find((u) => u.gameweek === forecast.targetGameweek);
  const bench: BenchPlayer[] = (forecast.squad.yourBench ?? [])
    .map((id) => byId.get(id))
    .filter((p): p is NonNullable<typeof p> => !!p && p.position !== "GKP")
    .map((p) => {
      const u = week?.players.find((x) => x.id === p.id);
      return { id: p.id, webName: p.webName, xp: u?.projectedPoints ?? null, minutesRisk: !!u?.minutesRisk, chance: p.availability?.chance ?? null };
    });
  const fix = benchOrderFix(bench);
  if (fix && forecast.squad.startingXi.includes(fix.behind.id)) {
    return `Start ${fix.behind.webName}, on your bench last week (${fix.behind.xp!.toFixed(1)} xP)`;
  }
  if (fix) return `Put ${fix.behind.webName} ahead of ${fix.ahead.webName} on your bench (${fix.reason})`;
  const doubtfulStarter = forecast.squad.startingXi.some((id) => {
    const p = byId.get(id);
    return p && p.position !== "GKP" && availabilityFlag(p.availability) != null;
  });
  // bench[0] is always the goalkeeper (squad.ts)
  const sub = byId.get(forecast.squad.bench[1]);
  const doubt = sub ? availabilityFlag(sub.availability) : null;
  return doubtfulStarter && doubt ? `your likely first sub, ${sub!.webName}, is also a doubt (${doubt.label})` : null;
}
