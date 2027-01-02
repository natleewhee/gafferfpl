import { test } from "node:test";
import assert from "node:assert/strict";
import { playerProjection, playerStatus, type LiveElement } from "../../src/lib/liveBlend.ts";

const el = (over: Partial<LiveElement>): LiveElement => ({
  points: 0, minutes: 0, goalsConceded: 0, fixtureStarted: true, fixtureFinished: false, breakdown: [], ...over,
});
const line = (identifier: string, points: number) => ({ identifier, points, value: 1 });
const defender = { appearance: 2, goals: 0.3, cleanSheet: 1.6, bonus: 0.2 }; // 40% to keep a clean sheet
const total = (e: LiveElement, c: Record<string, number>) => playerProjection(e, c, "playing").contribution;
const near = (a: number, b: number, within: number) => assert.ok(Math.abs(a - b) <= within, `${a} vs ${b}`);

test("appearance points already shown aren't expected again", () => {
  const only = { appearance: 2 };
  near(total(el({ minutes: 1, clock: 1, points: 1 }), only), 2, 0.06);
  near(total(el({ minutes: 60, clock: 60, points: 2 }), only), 2, 1e-9);
  // on at 75 minutes: he can't reach 60
  near(total(el({ minutes: 5, clock: 80, points: 1 }), only), 1, 1e-9);
});

test("a clean sheet gets likelier as the match goes on, with no jump when FPL adds its 4 points", () => {
  const at = (minutes: number) =>
    minutes < 60
      ? total(el({ elementType: 2, minutes, clock: minutes, points: 1 }), { cleanSheet: 1.6, appearance: 2 })
      : total(el({ elementType: 2, minutes, clock: minutes, points: 6, breakdown: [line("clean_sheets", 4)] }), { cleanSheet: 1.6, appearance: 2 });
  near(at(1), 3.6, 0.2);
  assert.ok(at(45) > at(1) && at(80) > at(61));
  near(at(60), at(59), 0.1);
  assert.equal(at(90), 6);
  // conceded: nothing to come from it
  near(total(el({ elementType: 2, minutes: 70, clock: 70, points: 2, goalsConceded: 1 }), { cleanSheet: 1.6, appearance: 2 }), 2, 1e-9);
});

test("live bonus counts for more as the match runs out", () => {
  const at = (minutes: number) => total(el({ minutes, clock: minutes, points: 3, breakdown: [line("bonus", 3)] }), { bonus: 0.2, appearance: 2 });
  assert.ok(at(30) < at(70));
  assert.equal(at(90), 3);
});

test("an unused substitute is no longer expected to play the whole match", () => {
  assert.ok(total(el({ clock: 30 }), defender) < 0.7);
  assert.equal(total(el({ clock: 90 }), defender), 0);
  // minutes can lag the kickoff: nobody is written off in the first moments
  assert.ok(total(el({ clock: 1 }), defender) > 3.9);
});

test("a starter behind his club's clock is off the pitch on the first load", () => {
  const now = "2027-01-02T16:30:00Z";
  assert.equal(playerStatus(el({ started: true, minutes: 63, clock: 75 }), undefined, now, undefined), "offPitch");
  assert.equal(playerStatus(el({ started: true, minutes: 74, clock: 75 }), undefined, now, undefined), "playing");
  assert.equal(playerStatus(el({ minutes: 10, clock: 75 }), undefined, now, undefined), "playing"); // came on
});
