import test from "node:test";
import assert from "node:assert/strict";
import type { EoGroup } from "@/lib/eoTypes";
import { FEED_EVENTS, feedEvents, settledLive, alertText, alertTone, alertsFor, effectText, leagueEffect, leagueStanding, parseWatchStore, parseWatched, shortNames, toggleWatched } from "@/lib/leagueWatch";
import { advanceStore } from "@/lib/swings";

const league = (...mults: [string, Record<string, number>][]): EoGroup => {
  const eo: Record<string, number> = {};
  for (const [, m] of mults) for (const [k, v] of Object.entries(m)) eo[k] = (eo[k] ?? 0) + (100 * v) / mults.length;
  return { id: "league", label: "Pub", gameweek: 6, n: mults.length, asOf: null, eo, managers: mults.map(([name, mult], id) => ({ id, name, mult })) };
};
const goal = (mult: number, points = 5) => ({ playerId: 7, points, mult });

test("a goal by a player only rivals have costs you, and names them", () => {
  const x = leagueEffect(goal(0), league(["Dan Smith", { "7": 2 }], ["Sam Lee", { "7": 1 }], ["Priya Rao", {}]));
  assert.equal(x.impact, -5);
  assert.equal(effectText(x), "lose to Dan, Sam"); // the captain's owner, the bigger swing, first
});

test("a goal by a player only you have gains on everyone", () => {
  const x = leagueEffect(goal(1), league(["Dan", {}], ["Sam", {}]));
  assert.equal(x.impact, 5);
  assert.equal(effectText(x), "gain on all 2");
});

test("when it cuts both ways the smaller side is named and the other counted", () => {
  const x = leagueEffect(goal(1), league(["Dan", { "7": 2 }], ["Sam", {}], ["Priya", {}], ["Jo", { "7": 1 }]));
  assert.equal(effectText(x), "lose to Dan, gain on 2 of 4");
});

test("the league impact is the average of the moves against each rival", () => {
  const rivals: [string, Record<string, number>][] = [["A", { "7": 3 }], ["B", { "7": 1 }], ["C", {}]];
  const x = leagueEffect(goal(2), league(...rivals));
  const mean = rivals.reduce((s, [, m]) => s + 5 * (2 - (m["7"] ?? 0)), 0) / 3;
  assert.ok(Math.abs(x.impact - mean) < 1e-9);
});

test("a red card for a rival's player is a gain, and the same share for all is no change", () => {
  assert.equal(effectText(leagueEffect(goal(0, -3), league(["Dan", { "7": 1 }], ["Sam", {}]))), "gain on Dan");
  assert.equal(effectText(leagueEffect(goal(1), league(["Dan", { "7": 1 }], ["Sam", { "7": 1 }]))), "no change");
});

test("long lists are cut, and shared first names get an initial", () => {
  const five = ["A", "B", "C", "D", "E"].map((n): [string, Record<string, number>] => [n, { "7": 1 }]);
  assert.equal(effectText(leagueEffect(goal(0), league(...five, ["F", {}]))), "lose to A, B and 3 more");
  assert.deepEqual(shortNames(["Dan Smith", "dan Jones", "Sam"]), ["Dan S", "dan J", "Sam"]);
});

test("standing: points against the average after hits, and players still to kick off", () => {
  const live = {
    7: { points: 10, fixtureStarted: true },
    8: { points: 0, fixtureStarted: false },
    9: { points: 0, fixtureStarted: false },
  } as unknown as Parameters<typeof leagueStanding>[3];
  const s = leagueStanding({ 7: 1, 8: 2 }, 4, league(["Dan", { "7": 2, "8": 1, "9": 1 }], ["Sam", {}]), live);
  assert.equal(s.points, 10 - 4 - 10);
  assert.equal(s.toPlay, 1 - 1);
});

test("the choice is at most three leagues, each once, and bad saved values are dropped", () => {
  assert.deepEqual(parseWatched([1, 1, "2", -3, 4, 5, 6]), [1, 4, 5]);
  assert.deepEqual(parseWatched({}), []);
  assert.deepEqual(toggleWatched([1, 2, 3], 4), [1, 2, 3]);
  assert.deepEqual(toggleWatched([1, 2, 3], 2), [1, 3]);
  assert.equal(parseWatchStore({ gw: 1, squadKey: "", totals: {}, events: [] }), null); // no time of the last poll
});

test("the feed keeps goals and cards, not saves or goals conceded", () => {
  const live = (rows: [string, number, number][]) => ({ 7: { breakdown: rows.map(([identifier, points, value]) => ({ identifier, points, value })) } });
  const poll = (t: string, rows: [string, number, number][]) => ({ gameweek: 6, generatedAt: t, live: live(rows) });
  const first = advanceStore(null, poll("a", []), { 7: 1 }, null, { keep: FEED_EVENTS });
  const next = advanceStore(first, poll("b", [["goals_scored", 5, 1], ["saves", 1, 3], ["goals_conceded", -1, 2]]), { 7: 1 }, null, { keep: FEED_EVENTS });
  assert.deepEqual(next.events.map((e) => e.identifier), ["goals_scored"]);
});

test("pop-ups: what moves you comes first, biggest first, and goals nobody has share one", () => {
  const pub = league(["Dan", { "7": 2 }], ["Sam", { "8": 1 }]);
  const line = (playerId: number, name: string, label: string, points: number, mult = 0) => ({
    key: name, name, label, points, effects: [leagueEffect({ playerId, points, mult }, pub)],
  });
  const out = alertsFor([line(1, "Osorio", "goal", 5), line(8, "Isak", "assist", 3), line(2, "Wharton", "assist", 3), line(7, "Palmer", "goal", 5), line(9, "Raya", "penalty save", 5, 1)]);
  assert.deepEqual(out.map((a) => a.lines.map((l) => l.name)), [["Palmer"], ["Raya"], ["Isak"], ["Osorio", "Wharton"]]);
  assert.deepEqual(out.map(alertTone), [-1, 1, -1, 0]);
  assert.deepEqual(alertText(out[0]), { title: "Palmer goal +5", body: "Pub \u22125.0: lose to Dan" });
  assert.deepEqual(alertText(out[1]), { title: "Raya penalty save +5", body: "Pub +5.0: gain on all 2" });
  assert.deepEqual(alertText(out[3]), { title: "Osorio goal, Wharton assist", body: "None of you have them." });
  // you all have him, the same: not "none of you"
  const level = { ...line(3, "Saka", "goal", 5, 1), effects: [leagueEffect({ playerId: 3, points: 5, mult: 1 }, league(["Dan", { "3": 1 }]))] };
  assert.equal(alertText(alertsFor([level])[0]).body, "No change in your leagues.");
  assert.deepEqual(alertsFor([]), []);
});

test("bonus and clean sheets wait for full time, then come once; a goal doesn't wait", () => {
  const poll = (t: string, bonus: number, finished: boolean) => ({
    gameweek: 6,
    generatedAt: t,
    live: settledLive({
      7: {
        fixtureFinished: finished,
        breakdown: [{ identifier: "goals_scored", points: 5, value: 1 }, { identifier: "clean_sheets", points: 1, value: 1 }, ...(bonus ? [{ identifier: "bonus", points: bonus, value: bonus }] : [])],
      },
    } as unknown as Parameters<typeof settledLive>[0]),
  });
  let store = advanceStore(null, { gameweek: 6, generatedAt: "0", live: {} }, { 7: 1 }, null, { keep: FEED_EVENTS });
  for (const [t, b, done] of [["1", 0, false], ["2", 3, false], ["3", 1, false], ["4", 2, true], ["5", 2, true]] as const) {
    store = advanceStore(store, poll(t, b, done), { 7: 1 }, null, { keep: FEED_EVENTS });
  }
  const rows = feedEvents(store.events);
  assert.deepEqual(rows.map((e) => [e.at, e.label, e.points, e.big]), [["1", "goal", 5, true], ["4", "bonus, clean sheet", 3, false]]);
});

test("one row per player and poll, the goal named first", () => {
  const e = (identifier: string, label: string, points: number, playerId = 7) => ({ key: `t:${playerId}:${identifier}`, playerId, identifier, label, points, mult: 1, at: "t" });
  const rows = feedEvents([e("bonus", "bonus", 3), e("goals_scored", "goal", 4), e("assists", "assist", 3, 8)]);
  assert.deepEqual(rows.map((r) => [r.label, r.points]), [["goal, bonus", 7], ["assist", 3]]);
});

test("a feed saved with live bonus in it loses those rows and keeps the goals", () => {
  const ev = (identifier: string) => ({ key: identifier, playerId: 7, identifier, label: identifier, points: 1, mult: 1, at: "t" });
  const s = parseWatchStore({ gw: 6, squadKey: "7", at: "t", totals: { 7: [["bonus", 3, 3], ["goals_scored", 5, 1]] }, events: [ev("bonus"), ev("goals_scored")] })!;
  assert.deepEqual(s.events.map((e) => e.identifier), ["goals_scored"]);
  assert.deepEqual(s.totals, { 7: [["goals_scored", 5, 1]] });
  assert.deepEqual(parseWatchStore(s), s);
});
