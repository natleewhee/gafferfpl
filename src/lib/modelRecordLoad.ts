import fs from "fs";
import path from "path";
import { modelRecord, type ModelRecord, type RecordEntry } from "./modelRecord";

/** Server-side: data/record/running.json (resolved from the working directory on each call, so tests can
 * point it at a temp copy). Null when the file is missing, unreadable or has no scored week. */
export function loadModelRecord(): ModelRecord | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "record", "running.json"), "utf8"));
    const entries: unknown = raw?.entries;
    if (!Array.isArray(entries)) return null;
    const clean: RecordEntry[] = entries.filter(
      (e): e is RecordEntry => typeof e === "object" && e !== null && Number.isInteger((e as RecordEntry).gameweek),
    );
    return modelRecord(clean);
  } catch {
    return null;
  }
}
