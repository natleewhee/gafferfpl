import { NextRequest, NextResponse } from "next/server";
import { fpl, upstreamFailure } from "@/lib/fplApi";
import { liveGameweek, type FplBootstrap } from "@/lib/liveBlend";
import { buildLeagueEoGroup } from "@/lib/leagueEo";
import type { LeagueEoResponse } from "@/lib/eoTypes";
import { resolveTeamIdFromRequest } from "@/lib/teamId";

type FplEntry = { leagues?: { classic?: { id: number; name: string; league_type: string }[] } };

/** GET /api/league/eo?leagueId=&teamId= : effective ownership of the top 50 of one of the manager's own
 * classic mini-leagues (see src/lib/leagueEo.ts). Same membership rule as /api/league: a private
 * league ("x") the entry belongs to, anything else is a 403. */
export async function GET(request: NextRequest) {
  const json = (body: LeagueEoResponse, status = 200) => NextResponse.json(body, { status });
  try {
    const raw = request.nextUrl.searchParams.get("leagueId") ?? "";
    if (!/^\d{1,10}$/.test(raw) || Number(raw) < 1) return json({ error: "leagueId is required", code: "bad_request" }, 400);
    const leagueId = Number(raw);
    const teamId = resolveTeamIdFromRequest(request);

    const entry = await fpl<FplEntry>(`/entry/${teamId}/`);
    const member = (entry.leagues?.classic ?? []).some((l) => l.league_type === "x" && l.id === leagueId);
    if (!member) return json({ error: "You are not in that league", code: "not_member" }, 403);

    const gameweek = liveGameweek(await fpl<FplBootstrap>("/bootstrap-static/"));
    const group = await buildLeagueEoGroup({ leagueId, gameweek, excludeEntry: Number(teamId) });
    return json({ leagueId, group });
  } catch (err) {
    const { status, body } = upstreamFailure(err);
    return NextResponse.json(body, { status });
  }
}
