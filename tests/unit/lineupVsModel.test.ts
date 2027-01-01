import { test } from "node:test";
import assert from "node:assert/strict";
import { bestXi, lineupVsModel, lineupWeek } from "@/lib/lineupVsModel";
import type { Position } from "@/lib/liveBlend";

// ids 1-2 GKP, 3-7 DEF, 8-12 MID, 13-15 FWD
const POS: Record<number, Position> = {};
for (let i = 1; i <= 15; i++) POS[i] = i <= 2 ? "GKP" : i <= 7 ? "DEF" : i <= 12 ? "MID" : "FWD";
const positionOf = (id: number) => POS[id];
const ids = Array.from({ length: 15 }, (_, i) => i + 1);
// your XI: 1, 3-6, 8-11, 13-14 (4-4-2); bench 2, 7, 12, 15
const mineXi = [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14];
const picks = (mult: (id: number) => number) =>
  ids.map((id) => ({ element: id, position: mineXi.includes(id) ? mineXi.indexOf(id) + 1 : 12 + [2, 7, 12, 15].indexOf(id), multiplier: mult(id) }));
const live = (pts: Record<number, number>, benched: number[] = []) =>
  ids.map((id) => ({ id, stats: { minutes: benched.includes(id) ? 0 : 90, total_points: pts[id] ?? 2 } }));

test("bestXi takes the highest-projected legal shape", () => {
  const xp = (id: number) => (id === 15 ? 9 : id === 7 ? 0.5 : 3);
  const xi = bestXi(ids, positionOf, xp)!;
  assert.equal(xi.length, 11);
  assert.ok(xi.includes(15)); // the 9-point forward starts
  assert.ok(!xi.includes(7)); // the weak defender doesn't
});

test("a week: your counted points vs the model's XI, armband not doubled", () => {
  // the model rates forward 15 over forward 14; 15 scores 10, 14 scores 1
  const model: Record<string, number> = Object.fromEntries(ids.map((id) => [String(id), id === 15 ? 6 : id === 14 ? 1 : 3]));
  const w = lineupWeek(7, picks((id) => (id === 13 ? 2 : mineXi.includes(id) ? 1 : 0)), null, model, live({ 15: 10, 14: 1 }), positionOf)!;
  // yours: 9 starters on 2, forward 14 on 1, forward 13 (captain) counted once: 2
  assert.equal(w.mine, 2 * 10 + 1);
  assert.equal(w.sameXi, false);
  assert.ok(w.model > w.mine);
});

test("the model's XI gets FPL's autosubs too", () => {
  const model: Record<string, number> = Object.fromEntries(ids.map((id) => [String(id), id === 2 ? 0 : 3]));
  // the model's keeper is 1 (2 is projected 0); 1 doesn't play, so 2 comes on and scores 6
  const w = lineupWeek(8, picks((id) => (mineXi.includes(id) ? 1 : 0)), null, model, live({ 2: 6 }, [1]), positionOf)!;
  assert.ok(w.model >= 10 * 2 + 6);
});

test("Bench Boost weeks and short squads are skipped; totals and diffs", () => {
  const model: Record<string, number> = Object.fromEntries(ids.map((id) => [String(id), 3]));
  assert.equal(lineupWeek(7, picks(() => 1), "bboost", model, live({}), positionOf), null);
  assert.equal(lineupWeek(7, picks(() => 1).slice(0, 14), null, model, live({}), positionOf), null);
  const r = lineupVsModel([
    { gameweek: 5, mine: 50, model: 45, sameXi: false },
    null,
    { gameweek: 3, mine: 40, model: 40, sameXi: true },
    { gameweek: 4, mine: 30, model: 38, sameXi: false },
  ])!;
  assert.deepEqual(r.weeks.map((w) => w.gameweek), [3, 4, 5]);
  assert.equal(r.net, -3);
  assert.equal(r.differed, 2);
  assert.equal(r.wonDiffs, 1);
  assert.equal(r.lostDiffs, 1);
  assert.equal(lineupVsModel([null]), null);
});
