import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildTracker, type LiveElement, type LivePayload } from "../../src/lib/liveBlend.ts";
import {
  edgesAndThreats,
  eventImpact,
  groupLiveAverage,
  groupLivePoints,
  impactLedger,
  importanceOf,
  myLivePoints,
  myMultipliers,
  playerImportances,
  sumImpact,
} from "../../src/lib/importance.ts";

const here = dirname(fileURLToPath(import.meta.url));
const live = (name: string): LivePayload => JSON.parse(readFileSync(join(here, "..", "e2e", "fixtures", name), "utf8"));
const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ""} ${a} vs ${b}`);

const el = (points: number, breakdown: LiveElement["breakdown"]): LiveElement => ({
  points, minutes: 90, goalsConceded: 0, fixtureStarted: true, fixtureFinished: false, breakdown,
});

test("importance is my multiplier x 100 minus the group's EO", () => {
  assert.equal(importanceOf(2, 50), 150); // captained, group at 50%
  assert.equal(importanceOf(1, 100), 0); // everyone has him
  assert.equal(importanceOf(0, 95), -95);
  assert.equal(importanceOf(3, 20), 280);
  assert.equal(importanceOf(0, 0), 0);
});

test("multipliers follow the lineup after autosubs, with the armband doubled", () => {
  const payload = live("live-a.json");
  const view = buildTracker(payload, null);
  const m = myMultipliers(view, payload.picks.chip);
  assert.equal(Object.keys(m).length, 15);
  assert.equal(m[6], 2); // Saka, captain
  assert.equal(m[7], 1);
  for (const r of view.rows) assert.equal(m[r.id], r.inLineup ? (r.isArmband ? 2 : 1) : 0, r.webName);
  assert.equal(myMultipliers(view, "3xc")[6], 3);
});

test("a benched player counts 0, and a subbed-in one counts 1", () => {
  const payload = live("live-a.json");
  const view = buildTracker(payload, null);
  const rows = view.rows.map((r) => ({ ...r }));
  const bench = rows.find((r) => r.isBench && !r.inLineup)!;
  const starter = rows.find((r) => !r.isBench && !r.isArmband)!;
  bench.inLineup = true; // as if subbed in
  starter.inLineup = false; // and the starter went off
  const m = myMultipliers({ rows, armbandId: view.armbandId }, null);
  assert.equal(m[bench.id], 1);
  assert.equal(m[starter.id], 0);
});

test("my live points from multipliers match the tracker's current score", () => {
  const payload = live("live-a.json");
  const view = buildTracker(payload, null);
  const mine = myLivePoints(myMultipliers(view, null), payload.liveByElement);
  const score = view.rows.filter((r) => r.inLineup).reduce((s, r) => s + r.pointsSoFar, 0);
  near(mine, score);
});

test("the group's live points are the EO-weighted sum, and the hit comes off the average", () => {
  const liveMap = { 1: { points: 10 }, 2: { points: 4 }, 3: { points: 6 } };
  const eo = { "1": 200, "2": 50, "3": 100, "99": 80 }; // 99 has no live row: counts 0
  near(groupLivePoints(eo, liveMap), 20 + 2 + 6);
  near(groupLiveAverage(eo, liveMap, 1.5), 26.5);
  near(groupLiveAverage(eo, liveMap), 28);
  near(groupLivePoints({}, liveMap), 0);
});

test("importances cover my fifteen plus everyone the group holds", () => {
  const list = playerImportances({ 1: 2, 2: 1, 3: 0 }, { "1": 50, "9": 70, "4": 0 });
  const byId = new Map(list.map((p) => [p.id, p]));
  assert.deepEqual([...byId.keys()].sort(), [1, 2, 3, 9]); // 4 has EO 0 and isn't mine: left out
  assert.equal(byId.get(1)?.importance, 150);
  assert.equal(byId.get(2)?.importance, 100); // not in the group's list: EO 0
  assert.equal(byId.get(3)?.importance, 0);
  assert.equal(byId.get(9)?.importance, -70);
});

test("edges are the biggest positives; threats the most negative players not in my XI", () => {
  const list = playerImportances(
    { 1: 2, 2: 1, 3: 1, 4: 0 },
    { "1": 10, "2": 90, "3": 140, "4": 60, "7": 95, "8": 30, "9": 95 },
  );
  const { edges, threats } = edgesAndThreats(list);
  assert.deepEqual(edges.map((p) => [p.id, p.importance]), [[1, 190], [2, 10]]); // 3 is at -40: not an edge, and in my XI so not a threat
  assert.deepEqual(threats.map((p) => p.id), [7, 9, 4, 8]); // -95, -95 (id order), -60, -30
  assert.ok(threats.every((p) => p.mult === 0));
  assert.equal(edgesAndThreats(list, 1).edges.length, 1);
  assert.equal(edgesAndThreats(list, 2).threats.length, 2);
});

test("an event is worth its points x (my multiplier - EO/100)", () => {
  near(eventImpact(4, 2, 50), 6); // I captain him, half the group has him
  near(eventImpact(4, 0, 95), -3.8); // he scores and I don't have him
  near(eventImpact(4, 1, 100), 0);
  near(eventImpact(-1, 1, 20), -0.8);
});

test("the ledger labels each event with a count and prices it", () => {
  const ledger = impactLedger({
    mult: { 10: 2 },
    eo: { "10": 100 },
    live: { 10: el(14, [
      { identifier: "minutes", points: 2, value: 90 },
      { identifier: "goals_scored", points: 8, value: 2 },
      { identifier: "assists", points: 3, value: 1 },
      { identifier: "yellow_cards", points: -1, value: 1 },
      { identifier: "saves", points: 0, value: 2 },
      { identifier: "bonus", points: 2, value: 2 },
    ]) },
  });
  assert.deepEqual(ledger.map((x) => x.label), ["Minutes", "Goals ×2", "Assists", "Yellow card", "Bonus ×2"]); // the zero-point saves row is dropped
  const goals = ledger.find((x) => x.identifier === "goals_scored")!;
  assert.equal(goals.playerId, 10);
  assert.equal(goals.points, 8);
  near(goals.impact, 8); // 8 x (2 - 1)
});

test("points the breakdown does not list become an Other entry", () => {
  const ledger = impactLedger({ mult: { 1: 1 }, eo: {}, live: { 1: el(7, [{ identifier: "minutes", points: 2, value: 90 }]) } });
  assert.deepEqual(ledger.map((x) => [x.label, x.points]), [["Minutes", 2], ["Other", 5]]);
});

test("a player with nothing scored adds no entries", () => {
  assert.deepEqual(impactLedger({ mult: { 1: 1 }, eo: { "1": 50 }, live: { 1: el(0, []) } }), []);
});

test("invariant: total impact = my live points - the group's live points (before hits)", () => {
  const payload = live("live-a.json");
  const view = buildTracker(payload, null);
  const mult = myMultipliers(view, payload.picks.chip);
  // a group that holds some of my players, some he doesn't, and a few outside the fifteen
  const eo: Record<string, number> = { "1": 35.5, "2": 8, "3": 60, "5": 91.2, "6": 140.4, "7": 22, "8": 3, "11": 120.7, "20": 55, "21": 12.5, "30": 200 };
  const liveMap: Record<number, LiveElement> = { ...payload.liveByElement };
  // players outside my fifteen who have scored
  liveMap[20] = el(9, [{ identifier: "goals_scored", points: 5, value: 1 }, { identifier: "minutes", points: 2, value: 90 }, { identifier: "bonus", points: 2, value: 2 }]);
  liveMap[21] = el(-2, [{ identifier: "red_cards", points: -3, value: 1 }, { identifier: "minutes", points: 1, value: 40 }]);
  liveMap[30] = el(6, [{ identifier: "minutes", points: 2, value: 90 }, { identifier: "clean_sheets", points: 4, value: 1 }]);

  const ledger = impactLedger({ mult, eo, live: liveMap });
  const mine = myLivePoints(mult, liveMap);
  const theirs = groupLivePoints(eo, liveMap);
  near(sumImpact(ledger), mine - theirs);
  // and the same holds with a triple captain, and for a group with no overlap at all
  const triple = myMultipliers(view, "3xc");
  near(sumImpact(impactLedger({ mult: triple, eo, live: liveMap })), myLivePoints(triple, liveMap) - theirs);
  near(sumImpact(impactLedger({ mult, eo: {}, live: liveMap })), mine);
  // the average hit shifts the group's average but not the ledger
  near(groupLiveAverage(eo, liveMap, 2) , theirs - 2);
});

test("invariant holds when the breakdown disagrees with FPL's total", () => {
  const liveMap = { 1: el(10, [{ identifier: "goals_scored", points: 4, value: 1 }]), 2: el(3, [{ identifier: "minutes", points: 3, value: 90 }]) };
  const mult = { 1: 2, 2: 0 };
  const eo = { "1": 30, "2": 70 };
  near(sumImpact(impactLedger({ mult, eo, live: liveMap })), myLivePoints(mult, liveMap) - groupLivePoints(eo, liveMap));
});
