import { test } from "node:test";
import assert from "node:assert/strict";
import { weakestRuns, type RunRow } from "@/lib/weakestRuns";

const row = (id: number, position: string, group: RunRow["group"] = "starter"): RunRow => ({ id, webName: `P${id}`, position, group, swappedIn: false });

test("lowest totals first, outfield starters only, missing weeks count as zero", () => {
  const xp: Record<number, (number | null)[]> = {
    1: [1, 1, 1], // GKP: left out
    2: [5, 5, 5],
    3: [2, null, 2], // 4
    4: [3, 3, 3],
    5: [0.5, 0.5, 0.5], // sub: left out
    6: [4, 4, 4],
  };
  const r = weakestRuns([row(1, "GKP"), row(2, "FWD"), row(3, "DEF"), row(4, "MID"), row(5, "MID", "sub"), row(6, "DEF")], (x) => xp[x.id]);
  assert.deepEqual(r.map((w) => w.id), [3, 4, 6]);
  assert.equal(r[0].total, 4);
  assert.deepEqual(r[0].perGw, [2, 0, 2]);
});

test("no projections → skipped; fewer than n rows → all of them", () => {
  const r = weakestRuns([row(2, "FWD"), row(3, "DEF")], (x) => (x.id === 2 ? null : [1]), 3);
  assert.deepEqual(r.map((w) => w.id), [3]);
  assert.deepEqual(weakestRuns([row(3, "DEF")], () => [null, null]), []);
});
