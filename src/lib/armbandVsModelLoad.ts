import fs from "fs";
import path from "path";
import { armbandVsModel, armbandWeek, type ArmbandVsModel } from "./armbandVsModel";
import type { Position } from "./liveBlend";
import { lineupVsModel, lineupWeek, type LineupWeek } from "./lineupVsModel";

/** Server-side, the app's own team only (the only one whose weekly picks are kept): every gameweek
 * with a frozen model forecast, the team's picks and the live stats. Paths resolve from the working
 * directory on each call so tests can point them at a temp copy. With `positions`, the same weeks
 * also give your starting XI vs the model's (`lineup`, see lineupVsModel). */
export function loadArmbandVsModel(
  teamId: string,
  names: Map<number, string>,
  positions?: Map<number, string>,
): ArmbandVsModel | null {
  const data = path.join(process.cwd(), "data");
  const read = (...p: string[]) => JSON.parse(fs.readFileSync(path.join(data, ...p), "utf8"));
  try {
    const gws = fs
      .readdirSync(path.join(data, "predictions"))
      .map((f) => /^gw(\d+)\.json$/.exec(f)?.[1])
      .filter((g): g is string => !!g)
      .map(Number);
    const weeks = [];
    const lineups: (LineupWeek | null)[] = [];
    for (const gw of gws) {
      try {
        const pred = read("predictions", `gw${gw}.json`);
        const picks = read(`picks-${teamId}`, `gw${gw}.json`);
        const live = read("event-live", `gw${gw}.json`);
        if (!pred?.model || !Array.isArray(picks?.picks) || !Array.isArray(live?.elements)) continue;
        weeks.push(armbandWeek(gw, picks.picks, pred.model, live.elements, (id) => names.get(id) ?? `#${id}`));
        if (positions) {
          lineups.push(
            lineupWeek(gw, picks.picks, picks.active_chip, pred.model, live.elements, (id) => positions.get(id) as Position | undefined),
          );
        }
      } catch {
        // a week missing one of its three files isn't scored yet
      }
    }
    const armband = armbandVsModel(weeks);
    if (armband && positions) armband.lineup = lineupVsModel(lineups);
    return armband;
  } catch {
    return null;
  }
}
