import { test } from "node:test";
import assert from "node:assert/strict";
import type { LiveElement } from "../../src/lib/liveBlend.ts";
import { advanceStore, diffTotals, eventLabel, MAX_STORED_EVENTS, parseStore, squadKeyOf, swingLines, totalsOf, type SwingStore } from "../../src/lib/swings.ts";

const el = (breakdown: LiveElement["breakdown"]): LiveElement => ({ points: 0, minutes: 90, goalsConceded: 0, fixtureStarted: true, fixtureFinished: false, breakdown });
const goal = (n: number, per = 4) => ({ identifier: "goals_scored", points: n * per, value: n });
const mins = { identifier: "minutes", points: 2, value: 90 };
const poll = (n: number, live: Record<number, LiveElement>) => ({ gameweek: 6, generatedAt: `2026-10-11T14:${String(n).padStart(2, "0")}:00Z`, live });
const MULT = { 1: 1, 2: 2, 3: 0 };

test("labels say what happened, in the singular, plural or as removed", () => {
  assert.equal(eventLabel("goals_scored", 1), "goal");
  assert.equal(eventLabel("goals_scored", 2), "2 goals");
  assert.equal(eventLabel("assists", 1), "assist");
  assert.equal(eventLabel("clean_sheets", 1), "clean sheet");
  assert.equal(eventLabel("bonus", 2), "bonus");
  assert.equal(eventLabel("saves", 3), "save point");
  assert.equal(eventLabel("goals_scored", -1), "goal removed"); // VAR
  assert.equal(eventLabel("red_cards", -1), "red card removed");
  assert.equal(eventLabel("something_new", 1), "something new"); // unknown identifiers still read
});

test("totals leave out minutes and zero-point categories", () => {
  const t = totalsOf({ 1: el([mins, goal(1)]), 2: el([mins]), 3: el([{ identifier: "saves", points: 0, value: 2 }]), 4: undefined });
  assert.deepEqual(t, { "1": [["goals_scored", 4, 1]] });
});

test("diffing finds new, grown and taken-away events", () => {
  const prev = totalsOf({ 1: el([goal(1)]), 2: el([{ identifier: "bonus", points: 1, value: 1 }]), 3: el([goal(1)]) });
  const cur = totalsOf({
    1: el([goal(2)]), // a second goal
    2: el([{ identifier: "bonus", points: 3, value: 3 }]), // bonus grew
    3: el([]), // VAR took it away
    4: el([{ identifier: "assists", points: 3, value: 1 }]), // new player
  });
  const d = diffTotals(prev, cur).sort((a, b) => a.playerId - b.playerId);
  assert.deepEqual(d, [
    { playerId: 1, identifier: "goals_scored", points: 4, count: 1 },
    { playerId: 2, identifier: "bonus", points: 2, count: 2 },
    { playerId: 3, identifier: "goals_scored", points: -4, count: -1 },
    { playerId: 4, identifier: "assists", points: 3, count: 1 },
  ]);
  assert.deepEqual(diffTotals(prev, prev), []);
});

test("the first poll sets a baseline and makes up no events", () => {
  const s = advanceStore(null, poll(30, { 1: el([goal(1)]) }), MULT);
  assert.deepEqual(s.events, []);
  assert.deepEqual(s.totals, { "1": [["goals_scored", 4, 1]] });
});

test("with the previous poll in memory, the first stored poll can already show events", () => {
  const before = totalsOf({ 1: el([]) });
  const s = advanceStore(null, poll(31, { 1: el([goal(1)]) }), MULT, before);
  assert.equal(s.events.length, 1);
  assert.equal(s.events[0].label, "goal");
  assert.equal(s.events[0].mult, 1);
});

test("the next poll adds its events; an unchanged poll adds none", () => {
  let s = advanceStore(null, poll(30, { 1: el([]), 2: el([]) }), MULT);
  s = advanceStore(s, poll(31, { 1: el([goal(1)]), 2: el([]) }), MULT);
  s = advanceStore(s, poll(32, { 1: el([goal(1)]), 2: el([{ identifier: "assists", points: 3, value: 1 }]) }), MULT);
  s = advanceStore(s, poll(33, { 1: el([goal(1)]), 2: el([{ identifier: "assists", points: 3, value: 1 }]) }), MULT);
  assert.deepEqual(s.events.map((e) => [e.playerId, e.label, e.points, e.mult]), [[1, "goal", 4, 1], [2, "assist", 3, 2]]);
});

test("an event carries my multiplier from the moment it happened", () => {
  let s = advanceStore(null, poll(30, { 3: el([]) }), { 3: 0 });
  s = advanceStore(s, poll(31, { 3: el([goal(1)]) }), { 3: 0 });
  s = advanceStore(s, poll(32, { 3: el([goal(2)]) }), { 3: 1 }); // subbed on by the second goal
  assert.deepEqual(s.events.map((e) => e.mult), [0, 1]);
});

test("a reload carries on from the stored totals, so nothing scored meanwhile is lost", () => {
  let s = advanceStore(null, poll(30, { 1: el([]) }), MULT);
  s = parseStore(JSON.parse(JSON.stringify(s)))!; // through local storage
  s = advanceStore(s, poll(40, { 1: el([goal(1)]) }), MULT); // ten minutes later
  assert.equal(s.events.length, 1);
  assert.equal(s.events[0].at, "2026-10-11T14:40:00Z");
});

test("a new gameweek or a different squad starts over", () => {
  const s = advanceStore(advanceStore(null, poll(30, { 1: el([]) }), MULT), poll(31, { 1: el([goal(1)]) }), MULT);
  assert.equal(s.events.length, 1);
  const nextGw = advanceStore(s, { ...poll(32, { 1: el([goal(1)]) }), gameweek: 7 }, MULT);
  assert.deepEqual(nextGw.events, []);
  assert.equal(nextGw.gw, 7);
  const other = advanceStore(s, poll(33, { 1: el([goal(2)]) }), { 1: 1, 9: 1 });
  assert.deepEqual(other.events, []);
  assert.equal(other.squadKey, squadKeyOf({ 1: 1, 9: 1 }));
});

test("only the newest events are kept", () => {
  let s: SwingStore = advanceStore(null, poll(0, { 1: el([]) }), MULT);
  for (let i = 1; i <= MAX_STORED_EVENTS + 10; i++) s = advanceStore(s, { gameweek: 6, generatedAt: `t${i}`, live: { 1: el([goal(i)]) } }, MULT);
  assert.equal(s.events.length, MAX_STORED_EVENTS);
  assert.equal(s.events.at(-1)?.key, `t${MAX_STORED_EVENTS + 10}:1:goals_scored`);
});

test("a stored value that is not a store is dropped", () => {
  assert.equal(parseStore(null), null);
  assert.equal(parseStore("x"), null);
  assert.equal(parseStore({ gw: 6 }), null);
  assert.equal(parseStore({ gw: 6, squadKey: "1", totals: {}, events: [{ key: 1 }] }), null);
  assert.ok(parseStore({ gw: 6, squadKey: "1", totals: {}, events: [] }));
});

const ev = (i: number, playerId: number, points: number, mult: number, label = "goal") => ({ key: `k${i}`, playerId, identifier: "goals_scored", label, points, mult, at: "t" });

test("lines read 'Name event +pts -> impact vs group', newest first, at most five", () => {
  const events = [ev(1, 10, 4, 0), ev(2, 11, 4, 1), ev(3, 12, 5, 2), ev(4, 10, 4, 0), ev(5, 11, 4, 1), ev(6, 12, 5, 2), ev(7, 10, 4, 0)];
  const lines = swingLines({ events, eo: { "10": 95, "11": 50, "12": 100 }, groupLabel: "Top 1k", names: { 10: "Haaland", 11: "Saka", 12: "Palmer" } });
  assert.equal(lines.length, 5);
  assert.equal(lines[0].text, "Haaland goal +4 → −3.8 vs Top 1k"); // I don't have him, 95% do
  assert.equal(lines[1].text, "Palmer goal +5 → +5.0 vs Top 1k"); // captained, everyone has him
  assert.equal(lines[2].text, "Saka goal +4 → +2.0 vs Top 1k");
  assert.deepEqual(lines.map((l) => l.key), ["k7", "k6", "k5", "k4", "k3"]);
});

test("the same events are re-priced for another group", () => {
  const events = [ev(1, 10, 4, 0)];
  const names = { 10: "Haaland" };
  assert.equal(swingLines({ events, eo: { "10": 95 }, groupLabel: "Top 1k", names })[0].text, "Haaland goal +4 → −3.8 vs Top 1k");
  assert.equal(swingLines({ events, eo: { "10": 20 }, groupLabel: "Overall", names })[0].text, "Haaland goal +4 → −0.8 vs Overall");
});

test("events worth nothing here, or for nameless players, are skipped", () => {
  const events = [ev(1, 10, 4, 0), ev(2, 11, 4, 0), ev(3, 12, 4, 1)];
  const lines = swingLines({ events, eo: { "11": 50, "12": 100 }, groupLabel: "Overall", names: { 10: "Nobody", 11: "Isak" } });
  // 10: neither of us has him; 12: no name; only 11 remains
  assert.deepEqual(lines.map((l) => l.text), ["Isak goal +4 → −2.0 vs Overall"]);
});

test("a goal taken away reads as a negative event", () => {
  const lines = swingLines({ events: [ev(1, 10, -4, 2, "goal removed")], eo: { "10": 50 }, groupLabel: "Top 1k", names: { 10: "Saka" } });
  assert.equal(lines[0].text, "Saka goal removed −4 → −6.0 vs Top 1k");
});
