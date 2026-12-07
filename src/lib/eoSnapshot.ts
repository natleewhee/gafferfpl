import fs from "fs";
import path from "path";
import type { EoSnapshotFile } from "./eoTypes";

/* Reader for data/eo/top1k-gw{N}.json and overall-gw{N}.json, written by scripts/snapshot_eo.py. The path is resolved from the
 * working directory on each call (not at import) so tests can point it at a temp copy. */

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function isNumMap(v: unknown): v is Record<string, number> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every(isNum);
}

/** The shape check; returns the file, or null when it is not a usable EO snapshot. */
export function parseEoSnapshot(raw: unknown, gw: number): EoSnapshotFile | null {
  if (typeof raw !== "object" || raw === null) return null;
  const f = raw as Record<string, unknown>;
  if (f.gw !== gw || typeof f.asOf !== "string" || !isNum(f.n) || f.n < 0 || !isNumMap(f.eo)) return null;
  for (const k of ["benchOwn", "captainPct", "chips"] as const) {
    if (f[k] !== undefined && !isNumMap(f[k])) return null;
  }
  if (f.avgHit !== undefined && !isNum(f.avgHit)) return null;
  return f as unknown as EoSnapshotFile;
}

export type EoKind = "top1k" | "overall";

/** The EO snapshot of a kind for a gameweek, or null if the file is missing, unparseable or malformed. */
export function loadEoKind(gw: number, kind: EoKind): EoSnapshotFile | null {
  if (!Number.isInteger(gw) || gw < 1) return null;
  const file = path.join(process.cwd(), "data", "eo", `${kind}-gw${gw}.json`);
  try {
    return parseEoSnapshot(JSON.parse(fs.readFileSync(file, "utf8")), gw);
  } catch {
    return null;
  }
}

/** The Top 1k EO snapshot for a gameweek, or null if the file is missing, unparseable or malformed. */
export function loadEo(gw: number): EoSnapshotFile | null {
  return loadEoKind(gw, "top1k");
}

/** The Overall EO snapshot (a random sample of ~500 managers) for a gameweek, or null. */
export function loadOverallEo(gw: number): EoSnapshotFile | null {
  return loadEoKind(gw, "overall");
}
