import { forecastLiveInputs, poolLiveInputs, type LiveProjectionInputs } from "@/lib/liveBlend";
import { loadForecastFor, loadForecastUpTo } from "@/lib/snapshots";

/** The committed forecast built FOR the gameweek being played: data/forecast/gw{liveGw}.json,
 * else the newest file for an EARLIER gameweek. Never a later one: the newest file is built for
 * next week once the daily build has run mid-gameweek, which is the bug this avoids. */
export function forecastForLiveGameweek(liveGw: number) {
  return loadForecastFor(liveGw) ?? loadForecastUpTo(liveGw);
}

/** Per-player inputs for the league routes: the same file's whole pool, so any entry's picks get this
 * gameweek's xP. Nothing in it depends on who is asking, so a guest needs no forecast of their own. */
export function leagueInputsFor(liveGw: number): LiveProjectionInputs | null {
  const file = forecastForLiveGameweek(liveGw);
  return file && poolLiveInputs(file);
}

/** A team's season so far from FPL's /entry/{id}/history/: one row per gameweek, the one being played last. */
export type SeasonHistory = {
  current?: { event?: number; points?: number | null; event_transfers_cost?: number | null; overall_rank?: number | null }[];
};
type FinishedEvents = { id: number; finished?: boolean; average_entry_score?: number | null }[];

/* The same rules as par_margin() and rank_calibration() in scripts/compute_forecast.py: too few
 * finished gameweeks and the margin is provisional, or the rank unknown. */
const PAR_MARGIN_MIN_GAMEWEEKS = 3;
const RANK_MIN_GAMEWEEKS = 4;

/** A guest's par and rank inputs, worked out from their season history: their usual lead over the
 * gameweek average (the median, after hits) and their overall rank after the last few gameweeks. */
export function guestSeasonInputs(history: SeasonHistory, events: FinishedEvents): Pick<LiveProjectionInputs, "parMargin" | "marginProvisional" | "rankCalibration"> {
  const average = new Map(events.filter((e) => e.finished && e.average_entry_score != null).map((e) => [e.id, e.average_entry_score!]));
  const rows = [...(history.current ?? [])].sort((a, b) => (a.event ?? 0) - (b.event ?? 0));
  const done = rows.filter((r) => r.points != null && average.has(r.event ?? 0));
  const leads = done.map((r) => r.points! - (r.event_transfers_cost ?? 0) - average.get(r.event!)!).sort((a, b) => a - b);
  const mid = Math.floor(leads.length / 2);
  const enough = leads.length >= PAR_MARGIN_MIN_GAMEWEEKS;
  const last = rows.at(-1);
  return {
    parMargin: !enough ? 0 : leads.length % 2 ? leads[mid] : (leads[mid - 1] + leads[mid]) / 2,
    marginProvisional: !enough,
    rankCalibration:
      done.filter((r) => r.overall_rank).length < RANK_MIN_GAMEWEEKS
        ? null
        : {
            lastKnownRank: last?.overall_rank ?? null,
            lastKnownEvent: last?.event ?? null,
            recentRanks: Object.fromEntries(rows.slice(-3).filter((r) => r.event && r.overall_rank).map((r) => [String(r.event), r.overall_rank!])),
          },
  };
}

/** Inputs for /api/live.
 *
 * Expected points are per player, not per squad, so everyone reads them from the committed
 * gw{liveGw} file (its pool merged with its squad). The owner's par and rank inputs are in the same
 * file; a guest's come from their season history, so a guest never waits for a model run. */
export function liveInputsFor(args: {
  liveGw: number;
  owner: boolean;
  /** the guest's season history, or null when FPL didn't give it */
  history?: SeasonHistory | null;
  events?: FinishedEvents;
}): LiveProjectionInputs | null {
  const file = forecastForLiveGameweek(args.liveGw);
  if (!file) return null;
  const fromFile = poolLiveInputs(file);
  if (args.owner) {
    return { ...forecastLiveInputs(file), componentXpByElement: fromFile.componentXpByElement };
  }
  // Without the history a guest still gets live points and the projection; par and rank are rough,
  // so the payload says `provisional` and the screen labels them.
  if (!args.history) return { ...fromFile, provisional: true };
  return { ...fromFile, ...guestSeasonInputs(args.history, args.events ?? []) };
}
