import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expectedAverage, rankBeforeGameweek, buildLivePayload, buildTracker, hasStarted, isFixtureOver, type LivePayload } from "../../src/lib/liveBlend.ts";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name: string): LivePayload =>
  JSON.parse(readFileSync(join(here, "..", "e2e", "fixtures", name), "utf8"));

test("a match is over once FPL says finished or finished_provisional", () => {
  assert.equal(isFixtureOver({ finished: true }), true);
  assert.equal(isFixtureOver({ finished: false, finished_provisional: true }), true); // the bug that hid full time
  assert.equal(isFixtureOver({ finished: false, finished_provisional: false }), false);
  assert.equal(isFixtureOver(undefined), false);
});

test("players whose match is provisionally over show as finished, with bonus still due", () => {
  const rows = new Map(buildTracker(load("live-a.json"), null).rows.map((r) => [r.webName, r]));
  for (const name of ["Palmer", "King"]) {
    assert.equal(rows.get(name)?.status, "finished", `${name} is full time`);
    assert.equal(rows.get(name)?.bonusPending, true, `${name} bonus not confirmed yet`);
  }
  assert.equal(rows.get("Saka")?.bonusPending, false); // that match is fully confirmed
  assert.equal(rows.get("Van Dijk")?.status, "playing");
  assert.equal(rows.get("Porro")?.status, "notStarted");
});

test("the captain's points are doubled and counted once", () => {
  const view = buildTracker(load("live-a.json"), null);
  const captain = view.rows.find((r) => r.isArmband);
  assert.equal(captain?.webName, "Saka");
  assert.equal(captain?.pointsSoFar, 8); // 4 raw x 2
});

test("the second poll's goal shows up in the breakdown and the points", () => {
  const before = buildTracker(load("live-a.json"), null).rows.find((r) => r.webName === "Palmer");
  const after = buildTracker(load("live-b.json"), load("live-a.json")).rows.find((r) => r.webName === "Palmer");
  assert.equal((after?.pointsSoFar ?? 0) - (before?.pointsSoFar ?? 0), 5);
  assert.ok(after?.breakdown.some((b) => b.identifier === "goals_scored"));
});

/* eslint-disable @typescript-eslint/no-explicit-any */
import { benchCover } from "../../src/lib/liveBlend.ts";

test("benchCover: names who comes on if a pending starter doesn't play", () => {
  // 1 GK, 4 DEF (2-5), 4 MID (6-9), 2 FWD (10-11); bench: GK 12, DEF 13, MID 14, FWD 15
  const pos: Record<number, any> = { 1: "GKP", 12: "GKP", 13: "DEF", 14: "MID", 15: "FWD" };
  for (const i of [2, 3, 4, 5]) pos[i] = "DEF";
  for (const i of [6, 7, 8, 9]) pos[i] = "MID";
  for (const i of [10, 11]) pos[i] = "FWD";
  const starters = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const status: Record<number, any> = Object.fromEntries([...starters, 12, 13, 14, 15].map((i) => [i, "notStarted"]));
  const cover = benchCover(starters, [12, 13, 14, 15], status, pos);
  assert.equal(cover.length, 11);
  assert.equal(cover.find((c) => c.outId === 1)?.inId, 12); // keeper covered only by the bench keeper
  assert.equal(cover.find((c) => c.outId === 6)?.inId, 13); // first legal outfield sub in bench order
});

test("benchCover: no cover when the only legal sub didn't play, and finished starters are skipped", () => {
  const pos: Record<number, any> = { 1: "GKP", 12: "GKP", 13: "DEF" };
  for (const i of [2, 3, 4]) pos[i] = "DEF";
  for (const i of [5, 6, 7, 8, 9]) pos[i] = "MID";
  for (const i of [10]) pos[i] = "FWD";
  pos[11] = "MID";
  const starters = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const status: Record<number, any> = Object.fromEntries(starters.map((i) => [i, "notStarted"]));
  status[12] = "didNotPlay";
  status[13] = "didNotPlay";
  status[2] = "finished";
  const cover = benchCover(starters, [12, 13], status, pos);
  assert.ok(!cover.some((c) => c.outId === 2)); // already played, nothing to cover
  assert.equal(cover.find((c) => c.outId === 1)?.inId, null); // bench keeper didn't play
});

test("hasStarted trusts a past kickoff when FPL's started flag lags", () => {
  const now = "2026-10-18T15:35:00Z";
  assert.equal(hasStarted({ started: false, kickoff_time: "2026-10-18T15:30:00Z" }, now), true);
  assert.equal(hasStarted({ started: false, kickoff_time: "2026-10-18T16:30:00Z" }, now), false);
  assert.equal(hasStarted({ started: true, kickoff_time: null }, now), true);
  assert.equal(hasStarted(undefined, now), false);
});

test("Bench Boost counts the bench in the projected total and never subs", () => {
  const base = load("live-a.json");
  const off = buildTracker(base, null);
  const on = buildTracker({ ...base, picks: { ...base.picks, chip: "bboost" } }, null);
  assert.equal(on.benchBoost, true);
  assert.equal(off.benchBoost, false);
  assert.ok(on.projectedTotal >= off.projectedTotal);
  assert.equal(on.rows.some((r) => r.subbedIn || r.subbedOut), false);
  // The Live tab's "n of N still to play" counts inLineup rows: 15 on Bench Boost, 11 otherwise.
  assert.equal(on.rows.filter((r) => r.inLineup).length, 15);
  assert.equal(off.rows.filter((r) => r.inLineup).length, 11);
});

test("Triple Captain triples the armband player in rows and total", () => {
  const base = load("live-a.json");
  const off = buildTracker(base, null);
  const on = buildTracker({ ...base, picks: { ...base.picks, chip: "3xc" } }, null);
  const a = off.rows.find((r) => r.isArmband)!;
  const b = on.rows.find((r) => r.isArmband)!;
  assert.equal(b.contribution, (a.contribution / 2) * 3);
  assert.ok(Math.abs(on.projectedTotal - off.projectedTotal - a.contribution / 2) < 1e-9);
});

test("Bench Boost puts every player in the lineup; otherwise only the post-autosub XI", () => {
  const base = load("live-a.json");
  const off = buildTracker(base, null);
  const on = buildTracker({ ...base, picks: { ...base.picks, chip: "bboost" } }, null);
  assert.equal(on.rows.every((r) => r.inLineup), true);
  assert.equal(off.rows.filter((r) => r.inLineup).length, 11);
});

// A minimal double gameweek: club 1 (player 10) plays ARS on Sat (over) and LIV on Tue (not started).
function dgwPayload(over: { first: boolean; second: boolean }, hit = 0) {
  const fx = (id: number, h: number, a: number, kickoff: string, done: boolean) => ({
    event: 9, id, team_h: h, team_a: a, kickoff_time: kickoff,
    started: done, finished: done, finished_provisional: done,
    team_h_difficulty: 3, team_a_difficulty: 3,
  });
  return buildLivePayload({
    bootstrap: {
      events: [{ id: 9, is_current: true, deadline_time: "2026-10-17T10:00:00Z" }],
      elements: [{ id: 10, team: 1, element_type: 3, web_name: "Dbl", code: 1 }],
      teams: [{ id: 1, short_name: "AAA" }, { id: 2, short_name: "ARS" }, { id: 3, short_name: "LIV" }],
    } as never,
    live: { elements: [{ id: 10, stats: { total_points: 7, minutes: 90, goals_conceded: 0 } }] },
    fixtures: [
      fx(2, 1, 3, "2026-10-21T19:00:00Z", over.second),
      fx(1, 2, 1, "2026-10-18T14:00:00Z", over.first),
    ] as never,
    picks: {
      picks: [{ element: 10, position: 1, multiplier: 1, is_captain: false, is_vice_captain: false }],
      entry_history: { event_transfers_cost: hit },
    },
    inputs: { componentXpByElement: { "10": { appearance: 2 } }, parMargin: 0, marginProvisional: false, parBuffer: 4, parBufferProvisional: 8, rankCalibration: null },
    gameweek: 9,
    now: "2026-10-19T12:00:00Z",
  });
}

test("double gameweek: between the matches the player waits for the second, keeping the points banked", () => {
  const view = buildTracker(dgwPayload({ first: true, second: false }), null);
  const row = view.rows[0];
  assert.equal(row.status, "notStarted");
  assert.equal(row.pointsSoFar, 7);
  assert.equal(row.opponent, "LIV (H)");
  assert.deepEqual(row.otherOpponents, ["ARS (A)"]);
});

test("double gameweek: finished only once both matches are over", () => {
  const view = buildTracker(dgwPayload({ first: true, second: true }), null);
  assert.equal(view.rows[0].status, "finished");
});

test("the transfer hit is carried to the tracker view, outside the projection", () => {
  const withHit = buildTracker(dgwPayload({ first: true, second: true }, 4), null);
  const without = buildTracker(dgwPayload({ first: true, second: true }, 0), null);
  assert.equal(withHit.hit, 4);
  assert.equal(without.hit, 0);
  assert.equal(withHit.projectedTotal, without.projectedTotal);
});

// Blank gameweek: club 1 has no fixture; club 2 (ARS) plays and has finished.
function blankPayload(opts: { captainBlank: boolean; omitFromLive?: boolean; noFixtures?: boolean }) {
  const el = (id: number, team: number, type: number, name: string) => ({ id, team, element_type: type, web_name: name, code: id });
  const pick = (element: number, position: number, extra = {}) => ({
    element, position, multiplier: 1, is_captain: false, is_vice_captain: false, ...extra,
  });
  const gk = [el(1, 2, 1, "G1"), el(2, 2, 1, "G2")];
  const outfield = Array.from({ length: 13 }, (_, i) => el(10 + i, i === 0 ? 1 : 2, i < 4 ? 2 : i < 9 ? 3 : 4, `P${i}`));
  const squad = [...gk, ...outfield]; // 2 GK, 4 DEF, 5 MID, 4 FWD
  // Starting XI: GK, 4 DEF, 4 MID, 2 FWD. Bench: GK, MID, FWD, FWD.
  const order = [1, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 2, 18, 21, 22];
  const picks = order.map((id, i) =>
    pick(id, i + 1, id === 10 ? { is_captain: opts.captainBlank } : id === 11 ? { is_vice_captain: opts.captainBlank } : {}),
  );
  const fixture = {
    event: 9, id: 1, team_h: 2, team_a: 3, kickoff_time: "2026-10-17T14:00:00Z",
    started: true, finished: true, finished_provisional: true, team_h_difficulty: 3, team_a_difficulty: 3,
  };
  return buildLivePayload({
    bootstrap: {
      events: [{ id: 9, is_current: true, deadline_time: "2026-10-17T10:00:00Z" }],
      elements: squad,
      teams: [{ id: 1, short_name: "BLK" }, { id: 2, short_name: "ARS" }, { id: 3, short_name: "LIV" }],
    } as never,
    live: {
      elements: squad
        .filter((e) => !(opts.omitFromLive && e.team === 1))
        .map((e) => ({ id: e.id, stats: { total_points: e.team === 1 ? 0 : 2, minutes: e.team === 1 ? 0 : 90, goals_conceded: 0 } })),
    },
    fixtures: (opts.noFixtures ? [] : [fixture]) as never,
    picks: { picks },
    inputs: { componentXpByElement: {}, parMargin: 0, marginProvisional: false, parBuffer: 4, parBufferProvisional: 8, rankCalibration: null },
    gameweek: 9,
    now: "2026-10-19T12:00:00Z",
  });
}

test("a starter whose club has no match is 'did not play' and a bench player covers", () => {
  const view = buildTracker(blankPayload({ captainBlank: false }), null);
  const blank = view.rows.find((r) => r.id === 10)!;
  assert.equal(blank.status, "didNotPlay");
  assert.equal(blank.subbedOut, true);
  assert.equal(view.rows.filter((r) => r.subbedIn).length, 1);
});

test("a blank captain passes the armband to the vice-captain", () => {
  const view = buildTracker(blankPayload({ captainBlank: true }), null);
  assert.equal(view.armbandId, 11);
});

test("the blank rule holds even if FPL's live feed omits the player", () => {
  const view = buildTracker(blankPayload({ captainBlank: false, omitFromLive: true }), null);
  assert.equal(view.rows.find((r) => r.id === 10)!.status, "didNotPlay");
});

test("with no fixtures loaded at all nobody is blanked", () => {
  const view = buildTracker(blankPayload({ captainBlank: false, noFixtures: true }), null);
  assert.equal(view.rows.find((r) => r.id === 10)!.status, "notStarted");
});

/* ---------- double gameweek: xP split per match ---------- */

import { playerProjection, type LiveElement } from "../../src/lib/liveBlend.ts";

const comps = { appearance: 4, goals: 2, cleanSheet: 2, bonus: 1 }; // both matches together: 9
const perMatch = 9 / 2;
const half = { appearance: 2, goals: 1, cleanSheet: 1, bonus: 0.5 };
const el = (over: Partial<LiveElement>): LiveElement => ({
  points: 0, minutes: 0, goalsConceded: 0, fixtureStarted: false, fixtureFinished: false, breakdown: [], ...over,
});

test("a single match not yet started counts in full", () => {
  assert.equal(playerProjection(el({}), comps, "notStarted").remainingXp, 9);
  assert.equal(playerProjection(el({ legs: 1, legsDone: 0 }), comps, "notStarted").remainingXp, 9);
});

test("between the two matches of a double, remaining xP is one match", () => {
  const p = playerProjection(el({ legs: 2, legsDone: 1, points: 6 }), comps, "notStarted");
  assert.equal(p.remainingXp, perMatch);
  assert.equal(p.contribution, 6 + perMatch);
});

test("at 45 minutes of the first match of a double, half a match plus a whole one is left", () => {
  const p = playerProjection(el({ legs: 2, legsDone: 0, minutes: 45, points: 2 }), comps, "playing");
  const thisMatch = playerProjection(el({ minutes: 45, points: 2 }), half, "playing");
  assert.ok(Math.abs(p.remainingXp - (thisMatch.remainingXp + perMatch)) < 1e-9);
});

test("a goal conceded in a double only costs the current match's clean sheet", () => {
  const p = playerProjection(el({ legs: 2, legsDone: 0, minutes: 45, goalsConceded: 1 }), comps, "playing");
  const thisMatch = playerProjection(el({ minutes: 45, goalsConceded: 1 }), { ...half, cleanSheet: 0 }, "playing");
  assert.ok(Math.abs(p.remainingXp - (thisMatch.remainingXp + perMatch)) < 1e-9);
});


test("benchCover: a sub shared by two starters is a clash only when the pair can't both be replaced", () => {
  // 3-4-3: GK 1, DEF 2-4, MID 5-8, FWD 9-11
  const pos: Record<number, any> = { 1: "GKP", 12: "GKP", 13: "MID", 14: "DEF", 15: "MID", 16: "DEF" };
  for (const i of [2, 3, 4]) pos[i] = "DEF";
  for (const i of [5, 6, 7, 8]) pos[i] = "MID";
  for (const i of [9, 10, 11]) pos[i] = "FWD";
  const starters = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const status: Record<number, any> = Object.fromEntries([...starters, 12, 13, 14, 15, 16].map((i) => [i, "finished"]));
  status[2] = "notStarted";
  status[3] = "notStarted";
  // bench GK, MID, DEF, MID: a DEF out at 3 DEF needs the DEF (14), and there is only one
  let cover = benchCover(starters, [12, 13, 14, 15], status, pos);
  assert.deepEqual(cover.map((c) => [c.outId, c.inId, c.clashesWith]), [[2, 14, [3]], [3, 14, [2]]]);
  // bench GK, MID, DEF, DEF: 14 is still listed for both, but 16 covers the second
  cover = benchCover(starters, [12, 13, 14, 16], status, pos);
  assert.deepEqual(cover.map((c) => [c.outId, c.inId, c.clashesWith]), [[2, 14, []], [3, 14, []]]);
});

test("a points hit counts against the safety band and the rank estimate", () => {
  const base = load("live-b.json");
  // the average set so the week is green, 4.6 above the safe line, before any hit
  const atAverage = buildTracker(base, null);
  const p = { ...base, liveAverage: base.liveAverage + atAverage.gapToPar - atAverage.buffer - 4.6 };
  const clean = buildTracker(p, null);
  const hit = buildTracker({ ...p, picks: { ...p.picks, hit: 8 } }, null);
  assert.equal(clean.band, "green");
  assert.equal(hit.band, "amber");
  assert.ok(Math.abs(clean.gapToPar - hit.gapToPar - 8) < 1e-9);
  assert.equal(hit.projectedTotal, clean.projectedTotal); // the screen takes the hit off itself
  assert.ok(hit.estimatedRank!.rank > clean.estimatedRank!.rank);
});

const fieldPayload = (over: Partial<LivePayload> = {}): LivePayload => {
  const p = load("live-b.json");
  return {
    ...p,
    liveAverage: 5,
    eoGroups: { overall: { id: "overall", label: "Overall", gameweek: p.gameweek, n: 500, asOf: null, eo: { "9001": 200, "9002": 100 } } },
    componentXpByElement: { ...p.componentXpByElement, "9001": { goals: 6 }, "9002": { goals: 3 } },
    liveByElement: {
      ...p.liveByElement,
      9001: { points: 0, minutes: 0, goalsConceded: 0, fixtureStarted: false, fixtureFinished: false, bonusPending: false, breakdown: [] },
      9002: { points: 2, minutes: 90, goalsConceded: 0, fixtureStarted: true, fixtureFinished: true, bonusPending: false, breakdown: [] },
    } as LivePayload["liveByElement"],
    ...over,
  };
};

test("the verdict compares a whole-week projection with a whole-week average, not the average so far", () => {
  const p = fieldPayload();
  assert.equal(expectedAverage(p, null), 5 + 2 * 6); // the finished player is already in the 5
  const view = buildTracker(p, null);
  assert.equal(view.expectedAverage, 17);
  assert.ok(Math.abs(view.par - (17 + view.holdMargin)) < 1e-9);
});

test("the expected average: a slow FPL average is topped up, plain ownership is scaled to a team, no group means so far", () => {
  assert.equal(expectedAverage(fieldPayload({ liveAverage: 0 }), null), 2 + 12);
  const p = fieldPayload();
  const proxy = { ...p.eoGroups!.overall!, proxy: true, eo: { "9001": 2400 } };
  assert.equal(expectedAverage({ ...p, eoGroups: { overall: proxy } }, null), 5 + 12 * 6);
  assert.equal(expectedAverage({ ...p, eoGroups: undefined }, null), 5);
});

test("the rank estimate starts from the rank before this gameweek, not the one still moving", () => {
  const cal = { slope: 0, intercept: 0, sampleSize: 6, lastKnownRank: 999, lastKnownEvent: 19, recentRanks: { "17": 300_000, "18": 200_000, "19": 999 } };
  assert.equal(rankBeforeGameweek(cal, 19), 200_000);
  assert.equal(rankBeforeGameweek({ ...cal, recentRanks: undefined }, 20), 999);
  assert.equal(rankBeforeGameweek({ ...cal, recentRanks: undefined }, 19), null);
  assert.equal(rankBeforeGameweek(cal, 2), null);
});
