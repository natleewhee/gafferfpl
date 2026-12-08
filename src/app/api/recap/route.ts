import { NextRequest, NextResponse } from "next/server";
import { buildRecap, type Recap, type RecapInputs } from "@/lib/recap";
import { fpl as fplFetch, upstreamFailure } from "@/lib/fplApi";
import { liveFailureBody } from "@/lib/liveErrors";
import { resolveTeamIdFromRequest } from "@/lib/teamId";
import { top1kGroup } from "@/lib/eoGroups";
import { buildRecapVsField, type RecapVsField, type RecapVsInputs } from "@/lib/recapVsField";

const REVALIDATE = 300; // a finished gameweek barely changes
const fpl = <T,>(path: string) => fplFetch<T>(path, REVALIDATE);

type Bootstrap = {
  events: { id: number; finished?: boolean; data_checked?: boolean; average_entry_score?: number | null }[];
  elements: { id: number; web_name: string; selected_by_percent: string; code?: number; team: number }[];
  teams: { id: number; short_name: string }[];
};
type Live = { elements: { id: number; stats?: { total_points?: number; minutes?: number } }[] };

export type RecapResponse = {
  recap: Recap | null;
  /** Every finished gameweek, ascending, for the week picker. */
  gameweeks: number[];
  /** The gameweek against the Top 1k, from its frozen EO snapshot. Absent when there is no snapshot
   * (only the latest two gameweeks are kept) or it could not be worked out. */
  vsField?: RecapVsField;
};

/** Recap of a *finished* gameweek for the current team: the latest by
 * default, or `?gw=N` for an earlier one. Picks are only public once a
 * gameweek has finished, so this is by design never the gameweek in
 * progress. */
export async function GET(request: NextRequest) {
  try {
    const teamId = resolveTeamIdFromRequest(request);
    const bootstrap = await fpl<Bootstrap>("/bootstrap-static/");
    const finished = bootstrap.events
      .filter((e) => e.finished)
      .map((e) => e.id)
      .sort((a, b) => a - b);
    if (!finished.length) return NextResponse.json({ recap: null, gameweeks: [] } satisfies RecapResponse);
    const asked = new URL(request.url).searchParams.get("gw");
    const gameweek = asked == null ? finished[finished.length - 1] : Number(asked);
    if (!Number.isInteger(gameweek) || !finished.includes(gameweek)) {
      return NextResponse.json({ error: "gw must be a finished gameweek" }, { status: 400 });
    }

    const [picks, live, history, transfers] = await Promise.all([
      fpl<RecapInputs["picks"] & RecapVsInputs["picks"]>(`/entry/${teamId}/event/${gameweek}/picks/`),
      fpl<Live>(`/event/${gameweek}/live/`),
      fpl<{ current: RecapInputs["history"] }>(`/entry/${teamId}/history/`),
      fpl<RecapInputs["transfers"]>(`/entry/${teamId}/transfers/`),
    ]);

    const rawPoints: Record<number, number> = {};
    const minutes: Record<number, number> = {};
    for (const el of live.elements) {
      rawPoints[el.id] = el.stats?.total_points ?? 0;
      minutes[el.id] = el.stats?.minutes ?? 0;
    }
    const players: RecapInputs["players"] = {};
    const teamShort = new Map(bootstrap.teams.map((t) => [t.id, t.short_name]));
    for (const el of bootstrap.elements) {
      players[el.id] = {
        name: el.web_name,
        ownedPct: Number(el.selected_by_percent) || 0,
        code: el.code ?? null,
        team: teamShort.get(el.team),
      };
    }

    const recap = buildRecap({
      gameweek,
      picks,
      rawPoints,
      minutes,
      players,
      history: history.current ?? [],
      transfers,
      averageScore: bootstrap.events.find((e) => e.id === gameweek)?.average_entry_score ?? null,
    });
    const body: RecapResponse = { recap, gameweeks: finished };
    // the Top 1k comparison is extra: a bad or missing snapshot never takes the recap down with it
    try {
      const group = top1kGroup(gameweek);
      if (group && group.n > 0) {
        const names: Record<number, string> = {};
        for (const [id, p] of Object.entries(players)) names[Number(id)] = p.name;
        body.vsField = buildRecapVsField({ picks, rawPoints, minutes, names, hit: recap.hit, group });
      }
    } catch (err) {
      console.error("recap vsField", err);
    }
    return NextResponse.json(body);
  } catch (err) {
    const { status, body } = liveFailureBody(err, upstreamFailure(err));
    return NextResponse.json(body, { status });
  }
}
