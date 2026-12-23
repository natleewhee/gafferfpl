import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { armbandVsModel, armbandWeek } from "@/lib/armbandVsModel";
import { loadArmbandVsModel } from "@/lib/armbandVsModelLoad";

const pk = (element: number, position: number, extra: Partial<{ is_captain: boolean; is_vice_captain: boolean; multiplier: number }> = {}) => ({
  element,
  position,
  multiplier: extra.multiplier ?? (position <= 11 ? 1 : 0),
  is_captain: false,
  is_vice_captain: false,
  ...extra,
});
const live = (rows: [number, number, number][]) => rows.map(([id, minutes, total_points]) => ({ id, stats: { minutes, total_points } }));
const name = (id: number) => `P${id}`;

test("the model's captain is the top projection in your XI, never a benched player", () => {
  const w = armbandWeek(
    5,
    [pk(1, 1, { is_captain: true, multiplier: 2 }), pk(2, 2, { is_vice_captain: true }), pk(3, 12)],
    { "1": 4, "2": 6, "3": 9 },
    live([[1, 90, 3], [2, 90, 10], [3, 90, 20]]),
    name,
  );
  assert.equal(w.mine!.id, 1);
  assert.equal(w.model!.id, 2, "player 3 is on the bench");
  assert.equal(w.multiplier, 2);
});

test("vice takes the armband when the captain doesn't play, for both sides", () => {
  const w = armbandWeek(
    6,
    [pk(1, 1, { is_captain: true, multiplier: 2 }), pk(2, 2, { is_vice_captain: true }), pk(3, 3)],
    { "1": 2, "2": 1, "3": 9 },
    live([[1, 90, 5], [2, 90, 7], [3, 0, 0]]),
    name,
  );
  assert.equal(w.mine!.id, 1);
  assert.equal(w.model!.id, 1, "the model's top pick (3) didn't play, so its second (1) captains");
});

test("summary: agreed weeks, net over the weeks you differed, Triple Captain counts double", () => {
  const p = (id: number, points: number) => ({ id, name: name(id), points });
  const r = armbandVsModel([
    { gameweek: 3, mine: p(1, 9), model: p(2, 2), multiplier: 2 }, // +7
    { gameweek: 4, mine: p(1, 6), model: p(1, 6), multiplier: 2 }, // agreed
    { gameweek: 5, mine: p(3, 2), model: p(1, 8), multiplier: 3 }, // TC: −12
    { gameweek: 6, mine: null, model: p(1, 8), multiplier: 2 }, // unscored
  ])!;
  assert.equal(r.weeks.length, 3);
  assert.equal(r.agreed, 1);
  assert.equal(r.differed, 2);
  assert.equal(r.net, 7 - 12);
  assert.equal(r.wonDiffs, 1);
  assert.equal(r.lostDiffs, 1);
  assert.equal(armbandVsModel([]), null);
});

test("the shipped files: one week per frozen forecast with picks and live stats", () => {
  const r = loadArmbandVsModel("1168513", new Map())!;
  assert.ok(r.weeks.length >= 10);
  for (const w of r.weeks) assert.ok(w.multiplier >= 2, `GW${w.gameweek} has a captain`);
  assert.equal(r.agreed + r.differed, r.weeks.length);
});

test("loader: no data folder → null", () => {
  const cwd = process.cwd();
  try {
    process.chdir(mkdtempSync(join(tmpdir(), "arm-")));
    assert.equal(loadArmbandVsModel("1168513", new Map()), null);
  } finally {
    process.chdir(cwd);
  }
});
