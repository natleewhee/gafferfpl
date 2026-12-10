import { loadLatestForecast } from "@/lib/snapshots";

/* The committed forecast's player pool, on its own. The page ships the owner's forecast without it
 * (84% of the forecast, ~650k characters) so the first screen parses and hydrates sooner; AppShell
 * fetches this right after mount. Static, like the page: it is rebuilt with every deploy, which the
 * nightly data commit triggers, so the two always come from the same file. */
export const dynamic = "force-static";

export async function GET() {
  const forecast = loadLatestForecast();
  // generatedAt identifies the build: the client only merges a pool from the same forecast it was served
  return Response.json({ gameweek: forecast?.targetGameweek ?? null, generatedAt: forecast?.generatedAt ?? null, pool: forecast?.pool ?? [] });
}
