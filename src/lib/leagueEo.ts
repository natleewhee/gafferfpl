import { fpl } from "./fplApi";
import type { EoGroup, EoManager } from "./eoTypes";

/* Effective ownership of a mini-league's leading managers, for "vs the field". The group is the 50 best
 * by start-of-gameweek rank, excluding the manager asking. FPL load is bounded: two standings pages and
 * one picks call per manager (at most 8 in flight), and the whole read is kept in memory for 15 minutes
 * per (league, gameweek) so a refresh, or the same league opened by a friend, costs nothing. */

export const LEAGUE_EO_GROUP_SIZE = 50;
export const LEAGUE_EO_TTL_MS = 15 * 60 * 1000;
export const LEAGUE_EO_CONCURRENCY = 8;
const MAX_CACHED = 200;

type StandingsRow = { entry: number; rank: number; last_rank: number; player_name?: string; entry_name?: string };
type Standings = { league: { id: number; name: string }; standings: { results: StandingsRow[]; has_next: boolean } };
type PicksReply = {
  picks: { element: number; multiplier: number; is_captain?: boolean }[];
  active_chip?: string | null;
  entry_history?: { event_transfers_cost?: number } | null;
};
type PickSummary = { picks: PicksReply["picks"]; hit: number };

type Bundle = {
  at: number;
  leagueName: string;
  ranked: number[]; // entry ids, best start-of-gameweek rank first
  names: Map<number, string>; // entry id -> the manager's name (the team's when FPL has none)
  summaries: Map<number, Promise<PickSummary | null>>; // one picks read per entry; null = it failed
};

const cache = new Map<string, Bundle>();

export function clearLeagueEoCache(): void {
  cache.clear();
}

/** The manager's rank when the gameweek began; `rank` is the stand-in where FPL has no last_rank yet (0). */
const startRank = (r: StandingsRow) => (r.last_rank > 0 ? r.last_rank : r.rank);

async function readStandings(leagueId: number): Promise<Pick<Bundle, "leagueName" | "ranked" | "names">> {
  const path = (page: number) => `/leagues-classic/${leagueId}/standings/?page_standings=${page}`;
  const first = await fpl<Standings>(path(1), 900); // a failure here is the route's to report
  const rows = [...first.standings.results];
  if (first.standings.has_next) {
    try {
      rows.push(...(await fpl<Standings>(path(2), 900)).standings.results);
    } catch {
      // the first page alone still gives a group
    }
  }
  const seen = new Set<number>();
  const unique = rows.filter((r) => !seen.has(r.entry) && seen.add(r.entry));
  unique.sort((a, b) => startRank(a) - startRank(b) || a.entry - b.entry);
  return {
    leagueName: first.league.name,
    ranked: unique.map((r) => r.entry),
    names: new Map(unique.map((r) => [r.entry, r.player_name?.trim() || r.entry_name?.trim() || `Team ${r.entry}`])),
  };
}

async function bundleFor(leagueId: number, gameweek: number, now: number): Promise<Bundle> {
  const key = `${leagueId}:${gameweek}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < LEAGUE_EO_TTL_MS) return hit;
  const bundle: Bundle = { at: now, ...(await readStandings(leagueId)), summaries: new Map() };
  cache.delete(key);
  cache.set(key, bundle);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  return bundle;
}

function summaryFor(bundle: Bundle, gameweek: number, entry: number): Promise<PickSummary | null> {
  let p = bundle.summaries.get(entry);
  if (!p) {
    p = fpl<PicksReply>(`/entry/${entry}/event/${gameweek}/picks/`, 21600)
      .then((r) => (Array.isArray(r.picks) ? { picks: r.picks, hit: Number(r.entry_history?.event_transfers_cost) || 0 } : null))
      .catch(() => null);
    bundle.summaries.set(entry, p);
  }
  return p;
}

async function inBatches<T>(items: T[], limit: number, work: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

const oneDecimal = (x: number) => Math.round((x + 1e-9) * 10) / 10;

/** The league group for `gameweek`, without the manager `excludeEntry`. A manager whose picks cannot be
 * read is left out and lowers `n`; only a failure to read the standings throws. */
export async function buildLeagueEoGroup(args: {
  leagueId: number;
  gameweek: number;
  excludeEntry: number;
  now?: number;
}): Promise<EoGroup> {
  const { leagueId, gameweek, excludeEntry } = args;
  const now = args.now ?? Date.now();
  const bundle = await bundleFor(leagueId, gameweek, now);
  const chosen = bundle.ranked.filter((id) => id !== excludeEntry).slice(0, LEAGUE_EO_GROUP_SIZE);
  await inBatches(chosen, LEAGUE_EO_CONCURRENCY, (id) => summaryFor(bundle, gameweek, id));
  const all = await Promise.all(chosen.map((id) => bundle.summaries.get(id)!));
  const read = all.filter((s): s is PickSummary => s !== null);
  const managers: EoManager[] = chosen.flatMap((id, i) => {
    const s = all[i];
    if (!s) return [];
    return [{ id, name: bundle.names.get(id) ?? `Team ${id}`, mult: Object.fromEntries(s.picks.filter((p) => p.multiplier > 0).map((p) => [p.element, p.multiplier])) }];
  });
  if (chosen.length > 0 && read.length === 0) cache.delete(`${leagueId}:${gameweek}`); // every read failed: retry next time

  const n = read.length;
  const mult = new Map<number, number>();
  const captains = new Map<number, number>();
  let hits = 0;
  for (const s of read) {
    hits += s.hit;
    for (const p of s.picks) {
      if (p.multiplier > 0) mult.set(p.element, (mult.get(p.element) ?? 0) + p.multiplier);
      if (p.is_captain) captains.set(p.element, (captains.get(p.element) ?? 0) + 1);
    }
  }
  const pct = (m: Map<number, number>) => {
    const out: Record<string, number> = {};
    for (const [el, v] of [...m].sort((a, b) => a[0] - b[0])) {
      const x = oneDecimal((100 * v) / n);
      if (x > 0) out[String(el)] = x;
    }
    return out;
  };
  return {
    id: "league",
    label: bundle.leagueName,
    gameweek,
    n,
    asOf: new Date(bundle.at).toISOString(),
    eo: n ? pct(mult) : {},
    captainPct: n ? pct(captains) : {},
    avgHit: n ? oneDecimal(hits / n) : 0,
    managers,
  };
}
