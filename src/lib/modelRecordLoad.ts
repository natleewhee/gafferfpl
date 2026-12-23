import fs from "fs";
import path from "path";
import { modelRecord, positionBias, type ModelRecord, type RecordEntry } from "./modelRecord";

const POS: Record<number, string> = { 1: "GKP", 2: "DEF", 3: "MID", 4: "FWD" };

/** Every frozen forecast paired with that week's real points, as rows for positionBias. Positions come
 * from the newest bootstrap snapshot (a player's position doesn't change within a season). */
function biasRows(data: string): { position: string; projected: number; actual: number }[] {
  const read = (...p: string[]) => JSON.parse(fs.readFileSync(path.join(data, ...p), "utf8"));
  const boots = fs.readdirSync(path.join(data, "bootstrap-static")).filter((f) => f.endsWith(".json")).sort();
  if (!boots.length) return [];
  const boot = read("bootstrap-static", boots[boots.length - 1]);
  const posOf = new Map<number, string>((boot.elements as { id: number; element_type: number }[]).map((e) => [e.id, POS[e.element_type]]));
  const rows: { position: string; projected: number; actual: number }[] = [];
  for (const f of fs.readdirSync(path.join(data, "predictions"))) {
    if (!/^gw\d+\.json$/.test(f)) continue;
    try {
      const model = read("predictions", f).model as Record<string, number | null>;
      const live = read("event-live", f).elements as { id: number; stats: { total_points?: number } }[];
      const actual = new Map(live.map((e) => [e.id, e.stats.total_points ?? 0]));
      for (const [k, x] of Object.entries(model)) {
        const id = Number(k);
        const position = posOf.get(id);
        if (x == null || !position || !actual.has(id)) continue;
        rows.push({ position, projected: x, actual: actual.get(id)! });
      }
    } catch {
      // a week without its live points isn't scored yet
    }
  }
  return rows;
}

/** Server-side: data/record/running.json (resolved from the working directory on each call, so tests can
 * point it at a temp copy). Null when the file is missing, unreadable or has no scored week. */
export function loadModelRecord(): ModelRecord | null {
  const data = path.join(process.cwd(), "data");
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(data, "record", "running.json"), "utf8"));
    const entries: unknown = raw?.entries;
    if (!Array.isArray(entries)) return null;
    const clean: RecordEntry[] = entries.filter(
      (e): e is RecordEntry => typeof e === "object" && e !== null && Number.isInteger((e as RecordEntry).gameweek),
    );
    const record = modelRecord(clean);
    if (!record) return null;
    try {
      const bias = positionBias(biasRows(data));
      if (bias.length) record.bias = bias;
    } catch {
      // the record stands on its own without the position split
    }
    return record;
  } catch {
    return null;
  }
}
