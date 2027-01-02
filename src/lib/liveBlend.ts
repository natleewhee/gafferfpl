/** Pure helpers for the live gameweek tracker (KTD1: the route stays thin,
 * the blend happens on the client). This module shapes the `/api/live`
 * payload from raw FPL responses plus the daily snapshot, and — for the
 * client — blends live actuals with decayed baked xP, applies autosubs, and
 * scores par. Kept free of Next / React so a later pass can unit-test it. */

import type { Forecast, RankCalibration } from "@/lib/snapshots";
import { holdMargin, rankAfter, RANK_MODEL_FROM_GW } from "@/lib/rankModel";
import { inPlayRemaining } from "@/lib/inPlay";
import type { LiveEoGroups } from "@/lib/eoTypes";

/* ---------- /api/live payload ---------- */

export type BreakdownItem = { identifier: string; points: number; value: number };

export type LiveElement = {
  points: number;
  minutes: number;
  /** Minutes in the CURRENT match only. FPL's `minutes` is summed over a double gameweek, so
   * status and decay read this one; absent on a single-match payload (then `minutes` is it). */
  legMinutes?: number;
  goalsConceded: number; // live goals against the player's team, for the CS carve-out (KTD6)
  /** The current match's minute: the most any of his club's players has on the clock. Absent = not under way. */
  clock?: number;
  /** In the starting XI of the current match, per FPL (single-match weeks only). */
  started?: boolean;
  elementType?: number; // 1..4, for what a clean sheet is worth; sent while his match is under way
  fixtureStarted: boolean;
  fixtureFinished: boolean;
  /** Matches this club plays in the gameweek (2 in a double) and how many are already over. Absent = a single match. */
  legs?: number;
  legsDone?: number;
  bonusPending?: boolean; // the match is over but FPL hasn't confirmed it yet, so bonus points can still land
  breakdown: BreakdownItem[]; // FPL's own scoring categories, summed across legs (double GW)
};

export type FixtureLite = {
  kickoffTime: string | null;
  started: boolean;
  finished: boolean;
};

export type LivePicks = {
  starters: number[];
  bench: number[]; // in autosub order (bench GK first)
  captainId: number | null;
  viceCaptainId: number | null;
  /** FPL's active chip for the gameweek ("bboost", "3xc", ...), if any. */
  chip?: string | null;
  /** Points paid for extra transfers this gameweek (FPL's event_transfers_cost). */
  hit?: number;
};

export type Position = "GKP" | "DEF" | "MID" | "FWD";

/** One of the manager's fifteen, as the tracker needs to name and place them.
 * Identity comes from bootstrap (authoritative for the live picks), not the
 * daily forecast squad, which can lag a transfer. */
export type LiveSquadPlayer = {
  id: number;
  webName: string;
  position: Position;
  elementType: number; // 1..4
  slot: number; // pick position 1..15
  isCaptain: boolean;
  isViceCaptain: boolean;
  opponent: string | null; // "CHE (H)" for this gameweek, null if no fixture
  /** The club's other opponents this gameweek (a double gameweek), "ARS (A)" style. */
  otherOpponents: string[];
  /** FPL's difficulty for each of otherOpponents, in the same order. */
  otherFdrRatings: (number | null)[];
  /** Every fixture this gameweek in kickoff order, for the opponent strip: a double's legs stay in
   * the order they're played, instead of swapping once the first one ends. `over` marks a played leg. */
  legs?: { label: string; fdr: number | null; over: boolean }[];
  hasComponents: boolean; // false when the snapshot has no baked xP for this pick
  kickoffTime: string | null; // this gameweek's own fixture kickoff, for a not-yet-started player
  fdrRating: number | null; // FPL's 1 (easiest) .. 5 (hardest) for this gameweek's opponent
  code?: number; // FPL photo code, for the headshot
  team?: string; // FPL short name ("ARS"), for the kit colour; absent on payloads cached before it existed
};

export type LivePayload = {
  gameweek: number;
  generatedAt: string;
  matchesLive: boolean;
  dataChecked: boolean;
  liveAverage: number;
  liveByElement: Record<number, LiveElement>;
  picks: LivePicks;
  squad: LiveSquadPlayer[];
  fixtures: FixtureLite[];
  componentXpByElement: Record<string, Record<string, number>>;
  parMargin: number;
  marginProvisional: boolean;
  parBuffer: number;
  parBufferProvisional: number;
  nextDeadline: string | null; // the next not-yet-passed gameweek deadline, for the idle-state countdown
  rankCalibration: RankCalibration | null;
  totalPlayers?: number; // managers in the game, for the rank estimate
  /** True when the guest's season history could not be read: par, safety score and rank are rough. */
  provisional?: boolean;
  /** Highly-owned players the manager does not hold who still have a match to play (see `pickThreats`). */
  threats?: LiveThreat[];
  /** Effective ownership of comparison groups for "vs the field"; each group is absent when its data is missing. */
  eoGroups?: LiveEoGroups;
};

/** A popular player outside the manager's fifteen: the upside (or the rank
 * risk) of a match still to come. Ownership comes from bootstrap, xP from the
 * forecast pool; both are optional and the card hides what is missing. */
export type LiveThreat = {
  id: number;
  webName: string;
  team: string | null;
  ownedPct: number;
  opponent: string | null; // "CHE (H)"
  kickoffTime: string | null;
  onBench?: boolean; // one of your own 15, but on the bench (no Bench Boost): his points only count if he is subbed in
  components?: Record<string, number>; // baked xP legs, for the same decay maths the squad uses
};

// Minimal shapes of the FPL responses this module reads.
type FplEvent = {
  id: number;
  is_current?: boolean;
  is_next?: boolean;
  finished?: boolean;
  data_checked?: boolean;
  average_entry_score?: number | null;
  deadline_time?: string | null;
};
export type FplBootstrap = {
  events: FplEvent[];
  elements: { id: number; team: number; element_type: number; web_name: string; code?: number; selected_by_percent?: string | number | null; status?: string; chance_of_playing_next_round?: number | null }[];
  teams: { id: number; short_name: string }[];
  total_players?: number;
};
type FplExplainEntry = { fixture?: number; stats: FplExplainStat[] };
type FplExplainStat = { identifier: string; points: number; value: number };
type FplLiveElement = {
  id: number;
  stats?: { total_points?: number; minutes?: number; goals_conceded?: number; starts?: number };
  // one entry per fixture (two for a double gameweek); FPL's own scoring
  // breakdown, already split into named categories with the points each
  // contributed -- the source for the tracker's score breakdown.
  explain?: FplExplainEntry[];
};
export type FplLive = { elements: FplLiveElement[] };
/** The final whistle has gone. FPL sets `finished_provisional` when the match
 * ends and `finished` only once bonus points are confirmed, often an hour or
 * more later -- and sends `finished: false` meanwhile, so `finished ??
 * finished_provisional` never falls through to the provisional flag and kept a
 * match that had ended reading as live. */
export function isFixtureOver(f: { finished?: boolean; finished_provisional?: boolean } | undefined): boolean {
  return Boolean(f?.finished || f?.finished_provisional);
}

/** FPL's `started` flag can lag the real kickoff by minutes (the fixtures
 * endpoint is cached and updated by hand), so a kickoff time in the past or
 * minutes already on the clock also count as started. */
export function hasStarted(
  f: { started?: boolean; kickoff_time?: string | null } | undefined,
  nowIso: string,
): boolean {
  if (!f) return false;
  if (f.started) return true;
  return f.kickoff_time != null && Date.parse(f.kickoff_time) <= Date.parse(nowIso);
}

/** The fixture a club's players are in right now: the first one not yet over
 * (so between the two matches of a double gameweek it is the second), else
 * the last. */
export function currentFixture<T extends { finished?: boolean; finished_provisional?: boolean }>(
  list: T[],
): T | undefined {
  return list.find((f) => !isFixtureOver(f)) ?? list[list.length - 1];
}

export type FplFixture = {
  id?: number;
  event: number | null;
  started?: boolean;
  finished?: boolean;
  finished_provisional?: boolean;
  kickoff_time?: string | null;
  team_h: number;
  team_a: number;
  team_h_difficulty?: number | null;
  team_a_difficulty?: number | null;
  team_h_score?: number | null;
  team_a_score?: number | null;
};
type FplPick = { element: number; position: number; multiplier: number; is_captain: boolean; is_vice_captain: boolean };
export type FplPicks = {
  picks: FplPick[];
  active_chip?: string | null;
  entry_history?: { event_transfers_cost?: number } | null;
};

const POSITION_BY_ELEMENT_TYPE: Record<number, Position> = { 1: "GKP", 2: "DEF", 3: "MID", 4: "FWD" };

/** FPL's `explain` array is one entry per fixture (two for a double
 * gameweek); sum points/value per scoring category across legs so a DGW
 * player's breakdown reads as one list, not two. */
function explainBreakdown(explain: { stats: FplExplainStat[] }[] | undefined): BreakdownItem[] {
  const byIdentifier = new Map<string, BreakdownItem>();
  for (const leg of explain ?? []) {
    for (const stat of leg.stats) {
      const existing = byIdentifier.get(stat.identifier);
      if (existing) {
        existing.points += stat.points;
        existing.value += stat.value;
      } else {
        byIdentifier.set(stat.identifier, { ...stat });
      }
    }
  }
  return [...byIdentifier.values()];
}

/** The gameweek the live view tracks: the current event, else the next. */
export function liveGameweek(bootstrap: FplBootstrap): number {
  const current = bootstrap.events.find((e) => e.is_current);
  if (current) return current.id;
  const next = bootstrap.events.find((e) => e.is_next);
  return next ? next.id : bootstrap.events[bootstrap.events.length - 1]?.id ?? 0;
}

/** Per-component xP for whatever squad this payload is being built for, plus
 * the par-score inputs -- split out from ``Forecast`` so the same builder
 * works for a league entry that isn't "your" forecast (no par margin of its
 * own; ``componentXpByElement`` sourced from the pool instead of
 * ``squadComponents`` so it covers any player, not just your held 15). */
export type LiveProjectionInputs = {
  componentXpByElement: Record<string, Record<string, number>>;
  parMargin: number;
  marginProvisional: boolean;
  parBuffer: number;
  parBufferProvisional: number;
  rankCalibration: RankCalibration | null;
  /** The guest's season history couldn't be read, so these are pool-based fallbacks (par and rank are rough). */
  provisional?: boolean;
};

export function forecastLiveInputs(forecast: Forecast): LiveProjectionInputs {
  return {
    componentXpByElement: forecast.squadComponents ?? {},
    parMargin: forecast.parMargin ?? 0,
    marginProvisional: forecast.marginProvisional ?? true,
    parBuffer: forecast.parBuffer ?? 4,
    parBufferProvisional: forecast.parBufferProvisional ?? 8,
    rankCalibration: forecast.rankCalibration ?? null,
  };
}

/** Every pool player's target-gameweek component breakdown, keyed the same
 * way as ``squadComponents`` -- lets a league entry's arbitrary picks (not
 * just your own squad) get the same decay-based live projection. */
export function poolLiveInputs(forecast: Forecast): LiveProjectionInputs {
  const componentXpByElement: Record<string, Record<string, number>> = {};
  for (const p of forecast.pool ?? []) {
    if (p.components) componentXpByElement[String(p.id)] = p.components;
  }
  // A league entry's squad may include your own held players too (not in
  // `pool` if one of them is unavailable) -- squadComponents fills that gap.
  for (const [id, components] of Object.entries(forecast.squadComponents ?? {})) {
    if (!(id in componentXpByElement)) componentXpByElement[id] = components;
  }
  return {
    componentXpByElement,
    parMargin: 0,
    marginProvisional: true,
    parBuffer: forecast.parBuffer ?? 4,
    parBufferProvisional: forecast.parBufferProvisional ?? 8,
    rankCalibration: null, // your own rank history doesn't apply to a league entry that isn't you
  };
}

export function buildLivePayload(args: {
  bootstrap: FplBootstrap;
  live: FplLive;
  fixtures: FplFixture[];
  picks: FplPicks;
  inputs: LiveProjectionInputs;
  gameweek: number;
  now: string;
  /** Top-1k effective ownership (element id -> EO %), when the route has it: widens the threat pool. */
  top1kEo?: Record<string, number>;
}): LivePayload {
  const { bootstrap, live, fixtures, picks, inputs, gameweek, now } = args;

  const elementById = new Map(bootstrap.elements.map((el) => [el.id, el]));
  const teamName = new Map(bootstrap.teams.map((t) => [t.id, t.short_name]));
  const gwFixtures = fixtures.filter((f) => f.event === gameweek);

  // Fixtures per club, in kickoff order -- a double gameweek gives a club two.
  const fixturesByTeam = new Map<number, FplFixture[]>();
  for (const f of [...gwFixtures].sort(
    (a, b) => Date.parse(a.kickoff_time ?? "") - Date.parse(b.kickoff_time ?? "") || 0,
  )) {
    for (const team of [f.team_h, f.team_a]) fixturesByTeam.set(team, [...(fixturesByTeam.get(team) ?? []), f]);
  }

  const liveByElement: Record<number, LiveElement> = {};
  for (const el of live.elements) {
    const teamId = elementById.get(el.id)?.team ?? -1;
    const list = fixturesByTeam.get(teamId) ?? [];
    const f = currentFixture(list);
    // FPL's `minutes` and `goals_conceded` are summed over the gameweek. In a double, read the
    // current match's own figures off its explain entry (one per fixture, tagged with the fixture id).
    let goalsConceded = el.stats?.goals_conceded ?? 0;
    let legMinutes: number | undefined;
    if (list.length > 1 && f) {
      const entry = el.explain?.find((x) => x.fixture === f.id);
      const stat = (id: string) => entry?.stats.find((x) => x.identifier === id)?.value;
      legMinutes = stat("minutes") ?? 0;
      const against = f.team_h === teamId ? f.team_a_score : f.team_h_score;
      goalsConceded = stat("goals_conceded") ?? (typeof against === "number" ? against : 0);
    }
    liveByElement[el.id] = {
      points: el.stats?.total_points ?? 0,
      minutes: el.stats?.minutes ?? 0,
      legMinutes,
      goalsConceded,
      legs: list.length || 1,
      legsDone: list.filter((x) => isFixtureOver(x)).length,
      // Minutes already on the clock also mean "started", but only for a single
      // fixture: in a double gameweek they may belong to the first match.
      fixtureStarted: hasStarted(f, now) || (list.length <= 1 && (el.stats?.minutes ?? 0) > 0),
      fixtureFinished: isFixtureOver(f),
      bonusPending: list.some((x) => Boolean(x.finished_provisional && !x.finished)),
      breakdown: explainBreakdown(el.explain),
      ...(list.length <= 1 && el.stats?.starts ? { started: true } : {}),
    };
  }

  // The match clock, for the players not on it: unused substitutes and those taken off.
  const clockByTeam = new Map<number, number>();
  for (const el of live.elements) {
    const team = elementById.get(el.id)?.team ?? -1;
    const row = liveByElement[el.id];
    clockByTeam.set(team, Math.max(clockByTeam.get(team) ?? 0, row.legMinutes ?? row.minutes));
  }
  for (const el of live.elements) {
    const meta = elementById.get(el.id);
    const row = liveByElement[el.id];
    if (!meta || !row.fixtureStarted || row.fixtureFinished) continue;
    row.clock = clockByTeam.get(meta.team) ?? 0;
    row.elementType = meta.element_type;
  }

  // A player whose club has no match this gameweek (a blank, or a match
  // postponed out of it) scores nothing and counts as having not played, so
  // autosubs and the vice-captain's armband can apply. Keyed on the club, not
  // on FPL's live feed, which may leave such a player out. Skipped when no
  // fixtures loaded at all, so a failed fixtures fetch doesn't blank every club.
  if (gwFixtures.length > 0) {
    for (const p of picks.picks) {
      const team = elementById.get(p.element)?.team;
      if (team == null || (fixturesByTeam.get(team) ?? []).length > 0) continue;
      const existing = liveByElement[p.element];
      liveByElement[p.element] = {
        points: existing?.points ?? 0,
        minutes: 0,
        goalsConceded: 0,
        fixtureStarted: true,
        fixtureFinished: true,
        bonusPending: false,
        breakdown: existing?.breakdown ?? [],
      };
    }
  }

  const sorted = [...picks.picks].sort((a, b) => a.position - b.position);
  const starters = sorted.filter((p) => p.position <= 11).map((p) => p.element);
  const bench = sorted.filter((p) => p.position >= 12).map((p) => p.element);
  const captain = picks.picks.find((p) => p.is_captain);
  const vice = picks.picks.find((p) => p.is_vice_captain);
  const components = inputs.componentXpByElement;

  const squad: LiveSquadPlayer[] = sorted.map((p) => {
    const meta = elementById.get(p.element);
    const teamId = meta?.team ?? -1;
    const list = fixturesByTeam.get(teamId) ?? [];
    const f = currentFixture(list);
    let opponent: string | null = null;
    let fdrRating: number | null = null;
    if (f) {
      const home = f.team_h === teamId;
      const oppId = home ? f.team_a : f.team_h;
      opponent = `${teamName.get(oppId) ?? "???"} (${home ? "H" : "A"})`;
      // Read the difficulty off this same gameweek's fixture rather than the
      // latest forecast snapshot -- that snapshot can already be looking
      // ahead to next gameweek once it's been regenerated mid-gameweek,
      // which mismatched this FDR against the (correct) opponent above.
      fdrRating = (home ? f.team_h_difficulty : f.team_a_difficulty) ?? null;
    }
    return {
      id: p.element,
      webName: meta?.web_name ?? `#${p.element}`,
      position: POSITION_BY_ELEMENT_TYPE[meta?.element_type ?? 0] ?? "MID",
      elementType: meta?.element_type ?? 0,
      slot: p.position,
      isCaptain: p.is_captain,
      isViceCaptain: p.is_vice_captain,
      opponent,
      otherOpponents: list
        .filter((x) => x !== f)
        .map((x) => {
          const h = x.team_h === teamId;
          return `${teamName.get(h ? x.team_a : x.team_h) ?? "???"} (${h ? "H" : "A"})`;
        }),
      otherFdrRatings: list
        .filter((x) => x !== f)
        .map((x) => (x.team_h === teamId ? x.team_h_difficulty : x.team_a_difficulty) ?? null),
      legs: list.map((x) => {
        const h = x.team_h === teamId;
        return {
          label: `${teamName.get(h ? x.team_a : x.team_h) ?? "???"} (${h ? "H" : "A"})`,
          fdr: (h ? x.team_h_difficulty : x.team_a_difficulty) ?? null,
          over: list.length > 1 && isFixtureOver(x),
        };
      }),
      hasComponents: Boolean(components[String(p.element)]),
      kickoffTime: f?.kickoff_time ?? null,
      fdrRating,
      team: teamName.get(teamId),
      code: meta?.code,
    };
  });

  const event = bootstrap.events.find((e) => e.id === gameweek);
  const matchesLive = gwFixtures.some((f) => hasStarted(f, now) && !isFixtureOver(f));

  const nowMs = Date.parse(now);
  const nextDeadline =
    bootstrap.events
      .filter((e) => e.deadline_time && Date.parse(e.deadline_time) > nowMs)
      .sort((a, b) => Date.parse(a.deadline_time!) - Date.parse(b.deadline_time!))[0]
      ?.deadline_time ?? null;

  return {
    gameweek,
    generatedAt: now,
    matchesLive,
    dataChecked: Boolean(event?.data_checked),
    liveAverage: event?.average_entry_score ?? 0,
    liveByElement,
    picks: {
      starters,
      bench,
      captainId: captain?.element ?? null,
      viceCaptainId: vice?.element ?? null,
      chip: picks.active_chip ?? null,
      hit: picks.entry_history?.event_transfers_cost ?? 0,
    },
    squad,
    fixtures: gwFixtures.map((f) => ({
      kickoffTime: f.kickoff_time ?? null,
      started: hasStarted(f, now),
      finished: isFixtureOver(f),
    })),
    componentXpByElement: components,
    parMargin: inputs.parMargin,
    marginProvisional: inputs.marginProvisional,
    parBuffer: inputs.parBuffer,
    parBufferProvisional: inputs.parBufferProvisional,
    nextDeadline,
    rankCalibration: inputs.rankCalibration,
    ...(bootstrap.total_players ? { totalPlayers: bootstrap.total_players } : {}),
    threats: pickThreats({ bootstrap, picks, fixturesByTeam, teamName, components, top1kEo: args.top1kEo }),
    ...(inputs.provisional ? { provisional: true } : {}),
  };
}

export const THREAT_MIN_OWNED_PCT = 10;
const THREAT_MIN_EO = 10;
/** Candidates sent to the client, which ranks them by the chosen comparison group and shows five at most.
 * The top THREAT_BY_OWNED by ownership always come (so the plain-ownership list is unchanged); the rest of
 * the pool is the top by top-1k EO, so a player a group leans on is there to be promoted. */
const THREAT_POOL = 15;
const THREAT_BY_OWNED = 10;

/** A pool of up to 15 players the manager does not hold whose club still has a
 * match to finish this gameweek: the 10 most owned, then the highest top-1k EO
 * (at least 10%) until the pool is full, sent most-owned first. The client
 * re-ranks them by the group the manager is comparing with and shows five.
 * Needs a real ownership figure and a fixture, so a missing one just drops
 * that player. Without a top-1k EO map the pool is simply the 15 most owned. */
export function pickThreats(args: {
  bootstrap: FplBootstrap;
  picks: FplPicks;
  fixturesByTeam: Map<number, FplFixture[]>;
  teamName: Map<number, string>;
  /** This gameweek's baked xP (the gw{liveGw} pool), so a threat is priced for the match being played. */
  components: Record<string, Record<string, number>>;
  /** Top-1k EO by element id; when present, high-EO players outside the most-owned join the pool. */
  top1kEo?: Record<string, number>;
}): LiveThreat[] {
  const { bootstrap, picks, fixturesByTeam, teamName, components } = args;
  // Your own bench still counts as a threat (they are not in the XI), unless Bench Boost puts them in.
  const mine = new Set(
    picks.picks.filter((p) => p.position <= 11 || picks.active_chip === "bboost").map((p) => p.element),
  );
  const benched = new Set(picks.picks.filter((p) => !mine.has(p.element)).map((p) => p.element));
  const eoOf = (id: number) => args.top1kEo?.[String(id)] ?? 0;
  const eligible = bootstrap.elements
    .map((el) => ({ el, pct: Number(el.selected_by_percent) }))
    .filter(({ el, pct }) => !mine.has(el.id) && Number.isFinite(pct) && (pct >= THREAT_MIN_OWNED_PCT || eoOf(el.id) >= THREAT_MIN_EO))
    // ruled out (injured, suspended, unavailable, not in squad) or 0% chance: not a threat
    .filter(({ el }) => !["i", "s", "u", "n"].includes(el.status ?? "") && el.chance_of_playing_next_round !== 0)
    .map((c) => ({ ...c, fixture: (fixturesByTeam.get(c.el.team) ?? []).find((x) => !isFixtureOver(x)) }))
    .filter((c) => c.fixture != null); // blank, or every match already over
  const byOwned = eligible.filter((c) => c.pct >= THREAT_MIN_OWNED_PCT).sort((a, b) => b.pct - a.pct || a.el.id - b.el.id);
  const chosen = new Set(byOwned.slice(0, args.top1kEo ? THREAT_BY_OWNED : THREAT_POOL).map((c) => c.el.id));
  if (args.top1kEo) {
    const byEo = eligible.filter((c) => eoOf(c.el.id) >= THREAT_MIN_EO).sort((a, b) => eoOf(b.el.id) - eoOf(a.el.id) || a.el.id - b.el.id);
    for (const c of byEo) {
      if (chosen.size >= THREAT_POOL) break;
      chosen.add(c.el.id);
    }
    // still room (few high-EO players): top up with the next most owned
    for (const c of byOwned) {
      if (chosen.size >= THREAT_POOL) break;
      chosen.add(c.el.id);
    }
  }
  const out: LiveThreat[] = [];
  const ranked = eligible.filter((c) => chosen.has(c.el.id)).sort((a, b) => b.pct - a.pct || a.el.id - b.el.id);
  for (const { el, pct, fixture: f } of ranked) {
    if (!f) continue;
    const home = f.team_h === el.team;
    const opp = teamName.get(home ? f.team_a : f.team_h);
    out.push({
      id: el.id,
      webName: el.web_name,
      team: teamName.get(el.team) ?? null,
      ownedPct: pct,
      opponent: opp ? `${opp} (${home ? "H" : "A"})` : null,
      kickoffTime: f.kickoff_time ?? null,
      ...(benched.has(el.id) ? { onBench: true } : {}),
      components: components[String(el.id)],
    });
  }
  return out;
}

/* ---------- client blend (KTD6) ---------- */

export type PlayerStatus = "notStarted" | "playing" | "offPitch" | "finished" | "didNotPlay";

export type PlayerProjection = {
  pointsSoFar: number;
  remainingXp: number;
  contribution: number;
};

export type TrackerRow = {
  id: number;
  webName: string;
  position: Position;
  opponent: string | null;
  otherOpponents: string[];
  otherFdrRatings: (number | null)[];
  legs?: { label: string; fdr: number | null; over: boolean }[];
  status: PlayerStatus;
  minutes: number;
  pointsSoFar: number;
  remainingXp: number;
  contribution: number;
  expectedXp: number; // the model's full-match xP before kickoff (x2 for the armband), the bar to beat
  isBench: boolean;
  isArmband: boolean;
  inLineup: boolean; // counts towards the score: the post-autosub XI, or all 15 on Bench Boost
  isViceCaptain: boolean; // the named vice (the armband passes to them only if the captain doesn't play)
  subbedIn: boolean;
  subbedOut: boolean;
  noBakedXp: boolean;
  bonusPending: boolean; // finished, played, and FPL hasn't added bonus yet
  breakdown: BreakdownItem[];
  kickoffTime: string | null;
  fdrRating: number | null;
  team: string | null; // club short name, for the kit colour
  code: number | null; // FPL photo code, for the headshot
};

export type TrackerView = {
  projectedTotal: number;
  /** What the average manager should end the gameweek on: the average so far plus what is still to come. */
  expectedAverage: number;
  /** Points above that average you need to hold your rank. */
  holdMargin: number;
  par: number;
  buffer: number;
  band: "green" | "amber" | "red";
  gapToPar: number;
  lowConfidence: boolean;
  anyMatchStarted: boolean;
  armbandId: number | null;
  rows: TrackerRow[];
  estimatedRank: EstimatedRank | null;
  /** For each starter yet to play: who would come on if they end on zero minutes. */
  benchCover: BenchCoverItem[];
  /** Bench Boost is active: the bench counts towards the score. */
  benchBoost: boolean;
  /** Points paid for transfers this gameweek: shown against the score, not in the projection. */
  hit: number;
};

export type EstimatedRank = {
  rank: number;
  /** Overall rank before this gameweek: what the estimate moves from. */
  rankBefore: number;
};

/** Overall rank going into `gameweek`, or null when the forecast doesn't carry that week's. */
export function rankBeforeGameweek(calibration: RankCalibration | null, gameweek: number): number | null {
  if (!calibration || gameweek < RANK_MODEL_FROM_GW) return null;
  const rank =
    calibration.recentRanks?.[String(gameweek - 1)] ??
    (calibration.lastKnownEvent === gameweek - 1 ? calibration.lastKnownRank : null);
  return rank && rank > 0 ? rank : null;
}

/** What the average manager should finish the gameweek on: FPL's average so far, plus what the players
 * the field holds are still expected to score. Your own projection covers the whole week, so comparing
 * it with the average so far would call every week safe until the last match.
 *
 * Who the field holds is the Overall group: a sample of real teams (EO), or plain ownership when there
 * is no sample, scaled to a starting XI plus a captain. Without either it is the average so far. */
export function expectedAverage(payload: LivePayload, prev: LivePayload | null): number {
  const group = payload.eoGroups?.overall;
  if (!group) return payload.liveAverage;
  const owned = Object.entries(group.eo);
  const total = owned.reduce((s, [, eo]) => s + eo, 0);
  const scale = group.proxy && total > 0 ? (12 * 100) / total : 1;
  let soFar = 0;
  let remaining = 0;
  for (const [id, eo] of owned) {
    const components = payload.componentXpByElement[id] ?? {};
    const el = payload.liveByElement[id as unknown as number];
    const status = playerStatus(el, prev?.liveByElement[id as unknown as number], payload.generatedAt, prev?.generatedAt);
    const p = playerProjection(el, components, status);
    soFar += (eo / 100) * p.pointsSoFar;
    remaining += (eo / 100) * p.remainingXp;
  }
  // the larger of the two: if FPL is slow to update its average, points just scored still count
  return Math.max(payload.liveAverage, soFar * scale) + remaining * scale;
}

const MATCH_MINUTES = 90;
const OFF_PITCH_MIN_POLL_GAP_MS = 90_000;
export const MATCH_WINDOW_TAIL_MS = 150 * 60_000;

/** Sum of a baked component map, with the clean-sheet leg optionally zeroed
 * (goals already conceded) and every leg scaled by `decay`. */
export function remainingXp(
  components: Record<string, number>,
  decay: number,
  cleanSheetKilled: boolean,
): number {
  let sum = 0;
  for (const [key, value] of Object.entries(components)) {
    if (key === "cleanSheet") sum += cleanSheetKilled ? 0 : value * decay;
    else sum += value * decay;
  }
  return sum;
}

/** Classify a starter/bench player from the live element and the previous poll.
 * Off-pitch is inferred from a frozen minute count across a poll gap — FPL's
 * live feed has no "was subbed off" flag. The half-time plateau (44–46') is
 * excluded so a stopped clock at the break does not read as a substitution. */
export function playerStatus(
  el: LiveElement | undefined,
  prevEl: LiveElement | undefined,
  nowIso: string,
  prevIso: string | undefined,
): PlayerStatus {
  if (!el || !el.fixtureStarted) return "notStarted";
  if (el.fixtureFinished) return el.minutes > 0 ? "finished" : "didNotPlay";
  // In a double, `minutes` is summed over both matches; judge this match on its own.
  const minutes = el.legMinutes ?? el.minutes;
  const prevMinutes = prevEl ? prevEl.legMinutes ?? prevEl.minutes : undefined;
  if (minutes === 0) return "playing";
  // A starter behind his club's clock has been taken off (or sent off). Two minutes of slack for a
  // feed that updates players one at a time.
  if (el.started && el.clock != null && el.clock - minutes > 2) return "offPitch";
  // FPL's `finished`/`finished_provisional` flags can lag the final whistle by
  // a poll or two while stats are checked. Minutes cannot legitimately sit at
  // or past 90' for two separate polls without the match being over -- unlike
  // the mid-game plateau below, this needs no minimum poll gap, since the
  // routine ~60s tick cadence would otherwise never clear the (higher) gap
  // threshold used to rule out a false off-pitch read.
  if (prevEl && prevMinutes === minutes && minutes >= MATCH_MINUTES) return "finished";
  if (
    prevEl &&
    prevIso &&
    prevMinutes === minutes &&
    minutes < MATCH_MINUTES &&
    !(minutes >= 44 && minutes <= 46) &&
    Date.parse(nowIso) - Date.parse(prevIso) >= OFF_PITCH_MIN_POLL_GAP_MS
  ) {
    return "offPitch";
  }
  return "playing";
}

/* Double gameweeks: the engine adds both matches into one component total
 * (engine/model.py), so the per-match split here is an even one:
 * components / legs. Per-match components would need an engine change. */
export function playerProjection(
  el: LiveElement | undefined,
  components: Record<string, number>,
  status: PlayerStatus,
): PlayerProjection {
  const legs = Math.max(1, el?.legs ?? 1);
  const legsDone = Math.min(legs, Math.max(0, el?.legsDone ?? 0));
  switch (status) {
    case "notStarted": {
      // Every match still to start counts in full. Between the two matches of
      // a double only the second is left, on top of the points already banked.
      const remaining = remainingXp(components, (legs - legsDone) / legs, false);
      const banked = el?.points ?? 0;
      return { pointsSoFar: banked, remainingXp: remaining, contribution: banked + remaining };
    }
    case "playing": {
      const pointsSoFar = el?.points ?? 0;
      const later = Math.max(0, legs - legsDone - 1); // matches after the one in progress
      const oneMatch = Object.fromEntries(Object.entries(components).map(([key, value]) => [key, value / legs]));
      const remaining = inPlayRemaining(el, oneMatch) + remainingXp(oneMatch, later, false);
      return { pointsSoFar, remainingXp: remaining, contribution: pointsSoFar + remaining };
    }
    case "offPitch":
    case "finished": {
      const pointsSoFar = el?.points ?? 0;
      return { pointsSoFar, remainingXp: 0, contribution: pointsSoFar };
    }
    case "didNotPlay":
      return { pointsSoFar: 0, remainingXp: 0, contribution: 0 };
  }
}

/** FPL starting-XI shapes: one keeper, 3–5 at the back, 2–5 in midfield,
 * 1–3 up top, eleven in all. */
export function isValidFormation(positions: Position[]): boolean {
  if (positions.length !== 11) return false;
  const c: Record<Position, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  for (const p of positions) c[p] += 1;
  return (
    c.GKP === 1 &&
    c.DEF >= 3 &&
    c.DEF <= 5 &&
    c.MID >= 2 &&
    c.MID <= 5 &&
    c.FWD >= 1 &&
    c.FWD <= 3
  );
}

/** FPL autosub rule: each starter that finished on zero minutes is replaced by
 * the first bench player (in bench order) who actually featured and whose entry
 * keeps the formation legal. The bench keeper only ever covers the starting
 * keeper. */
export function autosubs(
  starters: number[],
  bench: number[],
  statusById: Record<number, PlayerStatus>,
  positionById: Record<number, Position>,
): { lineup: number[]; subbedIn: Set<number>; subbedOut: Set<number> } {
  const lineup = [...starters];
  const usedBench = new Set<number>();
  const subbedIn = new Set<number>();
  const subbedOut = new Set<number>();

  for (let i = 0; i < lineup.length; i += 1) {
    const outId = lineup[i];
    if (statusById[outId] !== "didNotPlay") continue;
    const outIsGk = positionById[outId] === "GKP";

    for (const benchId of bench) {
      if (usedBench.has(benchId)) continue;
      if (statusById[benchId] === "didNotPlay") continue;
      const inIsGk = positionById[benchId] === "GKP";
      if (outIsGk !== inIsGk) continue;

      const trial = lineup.map((id, j) => (j === i ? benchId : id));
      if (!isValidFormation(trial.map((id) => positionById[id]))) continue;

      lineup[i] = benchId;
      usedBench.add(benchId);
      subbedIn.add(benchId);
      subbedOut.add(outId);
      break;
    }
  }
  return { lineup, subbedIn, subbedOut };
}

export type BenchCoverItem = {
  outId: number;
  /** The bench player FPL's autosub rules would bring on, or null if nobody can. */
  inId: number | null;
  /** Other starters listed against the same sub for whom, if both miss out, the rules find nobody
   * for one of the two (each starter is checked on his own above; this replays the pair). */
  clashesWith: number[];
};

/** "If this starter doesn't play, who covers?" For every starter whose match
 * hasn't started, replay the autosub rules with that one player ending on
 * zero minutes and report who (if anyone) takes their place. Bench players
 * who have not yet played still count as available. */
export function benchCover(
  starters: number[],
  bench: number[],
  statusById: Record<number, PlayerStatus>,
  positionById: Record<number, Position>,
): BenchCoverItem[] {
  const out: BenchCoverItem[] = [];
  for (const id of starters) {
    if (statusById[id] !== "notStarted") continue;
    const hypothetical = { ...statusById, [id]: "didNotPlay" as PlayerStatus };
    const { lineup } = autosubs(starters, bench, hypothetical, positionById);
    const slot = starters.indexOf(id);
    out.push({ outId: id, inId: lineup[slot] !== id ? lineup[slot] : null, clashesWith: [] });
  }
  // a sub listed against two starters comes on only once: replay each such pair missing together
  for (let i = 0; i < out.length; i += 1) {
    for (let j = i + 1; j < out.length; j += 1) {
      const a = out[i];
      const b = out[j];
      if (a.inId == null || a.inId !== b.inId) continue;
      const both = { ...statusById, [a.outId]: "didNotPlay" as PlayerStatus, [b.outId]: "didNotPlay" as PlayerStatus };
      const { subbedOut } = autosubs(starters, bench, both, positionById);
      if (!subbedOut.has(a.outId) || !subbedOut.has(b.outId)) {
        a.clashesWith.push(b.outId);
        b.clashesWith.push(a.outId);
      }
    }
  }
  return out;
}

/** Is at least one current-gameweek match inside its live window (kickoff to
 * kickoff + 150 min)? The client uses this to start polling at kickoff without
 * waiting for a fresh `matchesLive` from the route, and to stop afterwards. */
export function withinMatchWindow(fixtures: FixtureLite[], nowMs: number): boolean {
  return fixtures.some((f) => {
    if (!f.kickoffTime) return false;
    const ko = Date.parse(f.kickoffTime);
    return Number.isFinite(ko) && nowMs >= ko && nowMs <= ko + MATCH_WINDOW_TAIL_MS;
  });
}

export function buildTracker(payload: LivePayload, prev: LivePayload | null): TrackerView {
  const positionById: Record<number, Position> = {};
  const statusById: Record<number, PlayerStatus> = {};
  const projById: Record<number, PlayerProjection> = {};

  for (const sp of payload.squad) {
    positionById[sp.id] = sp.position;
    const el = payload.liveByElement[sp.id];
    const prevEl = prev?.liveByElement[sp.id];
    const status = playerStatus(el, prevEl, payload.generatedAt, prev?.generatedAt);
    statusById[sp.id] = status;
    projById[sp.id] = playerProjection(el, payload.componentXpByElement[String(sp.id)] ?? {}, status);
  }

  // Bench Boost: all fifteen count and nobody is subbed.
  const benchBoost = payload.picks.chip === "bboost";
  const { lineup, subbedIn, subbedOut } = benchBoost
    ? {
        lineup: [...payload.picks.starters, ...payload.picks.bench],
        subbedIn: new Set<number>(),
        subbedOut: new Set<number>(),
      }
    : autosubs(payload.picks.starters, payload.picks.bench, statusById, positionById);
  const inLineup = new Set(lineup);
  const benchSet = new Set(payload.picks.bench);

  // The armband stays with the captain unless their own match is done and they
  // did not play, in which case it passes to the vice (FPL rule). Computed
  // before the total so the doubling below and each row's own numbers agree
  // on the same multiplier, rather than the total secretly double-counting
  // a captain whose row still shows their un-doubled points.
  const { captainId, viceCaptainId } = payload.picks;
  let armbandId: number | null = null;
  if (captainId != null && inLineup.has(captainId) && statusById[captainId] !== "didNotPlay") {
    armbandId = captainId;
  } else if (
    viceCaptainId != null &&
    inLineup.has(viceCaptainId) &&
    statusById[viceCaptainId] !== "didNotPlay"
  ) {
    armbandId = viceCaptainId;
  }

  // Triple Captain triples the armband; otherwise it doubles.
  const armbandMult = payload.picks.chip === "3xc" ? 3 : 2;

  let projectedTotal = 0;
  for (const id of lineup) {
    const contribution = projById[id]?.contribution ?? 0;
    projectedTotal += id === armbandId ? contribution * armbandMult : contribution;
  }

  const average = expectedAverage(payload, prev);
  const rankBefore = rankBeforeGameweek(payload.rankCalibration, payload.gameweek);
  // the margin for your rank when we know it, else the forecast's: your own usual lead over the average
  const margin = rankBefore != null ? holdMargin(rankBefore, payload.totalPlayers) : payload.parMargin;
  const marginProvisional = rankBefore == null && payload.marginProvisional;
  const par = average + margin;
  const buffer = marginProvisional ? payload.parBufferProvisional : payload.parBuffer;
  const anyMatchStarted = payload.fixtures.some((f) => f.started);
  const lowConfidence = marginProvisional || !anyMatchStarted;
  // FPL takes a hit off the total that sets your rank, so the band and the rank estimate do too
  const hit = payload.picks.hit ?? 0;
  const netProjected = projectedTotal - hit;
  const gapToPar = netProjected - par;

  let band: TrackerView["band"] = gapToPar < 0 ? "red" : gapToPar > buffer ? "green" : "amber";
  if (lowConfidence && band === "green") band = "amber"; // AE4: never assert green while thin

  const rows: TrackerRow[] = payload.squad.map((sp) => {
    const proj = projById[sp.id];
    const multiplier = sp.id === armbandId ? armbandMult : 1;
    return {
      id: sp.id,
      webName: sp.webName,
      position: sp.position,
      opponent: sp.opponent,
      otherOpponents: sp.otherOpponents,
      otherFdrRatings: sp.otherFdrRatings,
      legs: sp.legs,
      status: statusById[sp.id],
      minutes: payload.liveByElement[sp.id]?.minutes ?? 0,
      pointsSoFar: proj.pointsSoFar * multiplier,
      remainingXp: proj.remainingXp * multiplier,
      contribution: proj.contribution * multiplier,
      expectedXp: remainingXp(payload.componentXpByElement[String(sp.id)] ?? {}, 1, false) * multiplier,
      isBench: benchSet.has(sp.id),
      inLineup: inLineup.has(sp.id),
      isArmband: sp.id === armbandId,
      isViceCaptain: sp.id === viceCaptainId,
      subbedIn: subbedIn.has(sp.id),
      subbedOut: subbedOut.has(sp.id),
      noBakedXp: !sp.hasComponents,
      bonusPending: Boolean(payload.liveByElement[sp.id]?.bonusPending && (payload.liveByElement[sp.id]?.minutes ?? 0) > 0),
      breakdown: payload.liveByElement[sp.id]?.breakdown ?? [],
      kickoffTime: sp.kickoffTime,
      fdrRating: sp.fdrRating,
      team: sp.team ?? null,
      code: sp.code ?? null,
    };
  });

  return {
    projectedTotal,
    expectedAverage: average,
    holdMargin: margin,
    par,
    buffer,
    band,
    gapToPar,
    lowConfidence,
    anyMatchStarted,
    armbandId,
    rows,
    estimatedRank:
      rankBefore != null
        ? { rank: rankAfter(rankBefore, netProjected - average, payload.gameweek, payload.totalPlayers), rankBefore }
        : null,
    benchCover: benchBoost ? [] : benchCover(payload.picks.starters, payload.picks.bench, statusById, positionById),
    benchBoost,
    hit,
  };
}


/** A live row's fixtures this gameweek as opponent-strip legs ("CHE (H)" with its difficulty). */
export function liveLegs(row: {
  opponent: string | null;
  fdrRating: number | null;
  otherOpponents?: string[];
  otherFdrRatings?: (number | null)[];
  legs?: { label: string; fdr: number | null; over: boolean }[];
}): { label: string; fdr: number | null; over?: boolean }[] {
  if (row.legs?.length) return row.legs;
  if (!row.opponent) return [];
  return [
    { label: row.opponent, fdr: row.fdrRating },
    ...(row.otherOpponents ?? []).map((label, i) => ({ label, fdr: row.otherFdrRatings?.[i] ?? null })),
  ];
}
