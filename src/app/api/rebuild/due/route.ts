import { NextResponse } from "next/server";
import { dispatchRebuild, latestRebuildRun } from "@/lib/rebuildDispatch";
import { rebuildBlocked, rebuildDue } from "@/lib/rebuildDue";
import { loadLatestForecast } from "@/lib/snapshots";

/** At most one look at GitHub per warm instance in this long, however many people open the app. */
const CHECK_EVERY_MS = 5 * 60_000;
let lastCheck = 0;

/** Sent by the page when its forecast looks out of date (src/lib/rebuildDue.ts). Open to everyone,
 * unlike /api/rebuild: the caller decides nothing. A run starts only when this server's own forecast
 * is due one, none is going, and the last one neither just finished nor just failed. */
export async function POST() {
  const started = await startIfDue();
  return NextResponse.json({ ok: true, started }, { headers: { "Cache-Control": "no-store" } });
}

async function startIfDue(): Promise<boolean> {
  // a preview or a local server would rebuild the real site's data
  if (process.env.VERCEL_ENV !== "production") return false;
  const now = Date.now();
  if (now - lastCheck < CHECK_EVERY_MS) return false;
  const forecast = loadLatestForecast();
  if (!forecast || !rebuildDue(now, forecast.generatedAt, forecast.deadlineTime)) return false;
  lastCheck = now;
  const run = await latestRebuildRun();
  if (!run || rebuildBlocked(now, run)) return false; // can't tell counts as no
  return (await dispatchRebuild({ skipIfRunning: true })).rebuild === "started";
}
