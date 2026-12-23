import type { Forecast } from "./snapshots";
import { buildTicker, type TickerRow } from "./fixtureTicker";
import { BENCH_TOP, positionBars, weakestRuns, type WeakRun } from "./weakestRuns";

/* The fixture ticker's "furthest below the top 20 at their position", as one call: shared by the ticker
 * (which also needs its rows) and the week digest's Sell first row, so the two never disagree. */

export const SELL_HORIZON = 5;

export function sellFirstFrom(
  forecast: Pick<Forecast, "upcoming" | "pool">,
  rows: TickerRow[],
  gameweeks: number[],
  pool: Forecast["pool"] | undefined,
): WeakRun[] {
  // the model's xP for each row over the ticker's weeks: a transferred-in player's from the pool,
  // everyone else's from the forecast's own week-by-week projections
  const upcoming = forecast.upcoming.filter((u) => gameweeks.includes(u.gameweek));
  const poolById = new Map((pool ?? forecast.pool ?? []).map((p) => [p.id, p]));
  // the bar needs the whole player list, which loads after the first paint: nothing until it has
  if (poolById.size < 200) return [];
  const bars = positionBars([...poolById.values()], gameweeks.length);
  return weakestRuns(
    rows,
    (r) =>
      r.swappedIn
        ? (poolById.get(r.id)?.perGameweek.slice(0, gameweeks.length) ?? null)
        : upcoming.map((u) => u.players.find((p) => p.id === r.id)?.projectedPoints ?? null),
    bars,
  );
}

/** For callers without ticker rows: builds them the ticker's way. */
export function sellFirst(
  forecast: Pick<Forecast, "squad" | "upcoming" | "pool">,
  swaps: Parameters<typeof buildTicker>[1],
  lineup: Parameters<typeof buildTicker>[3],
  pool: Forecast["pool"] | undefined,
): { weak: WeakRun[]; gameweeks: number[] } {
  const { gameweeks, rows } = buildTicker(forecast, swaps, SELL_HORIZON, lineup);
  return { weak: sellFirstFrom(forecast, rows, gameweeks, pool), gameweeks };
}

export { BENCH_TOP };
