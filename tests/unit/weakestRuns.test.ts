import { test } from "node:test";
import assert from "node:assert/strict";
import { positionBars, weakestRuns, type RunRow } from "@/lib/weakestRuns";

const row = (id: number, position: string, group: RunRow["group"] = "starter"): RunRow => ({ id, webName: `P${id}`, position, group, swappedIn: false });

test("the bar is the average of each position's top players over the span; too few players → no bar", () => {
  const pool = [
    { position: "DEF", perGameweek: [3, 3, 9] },
    { position: "DEF", perGameweek: [1, 1, 9] },
    { position: "DEF", perGameweek: [0, 0, 0] },
    { position: "MID", perGameweek: [5, 5, 5] },
  ];
  const bars = positionBars(pool, 2, 2);
  assert.equal(bars.get("DEF"), 4, "(6 + 2) / 2; GW3 is outside the span");
  assert.equal(bars.has("MID"), false);
});

test("ranks by the gap to the bar, so a defender isn't weakest just for being a defender", () => {
  const bars = new Map([["DEF", 10], ["MID", 20], ["GKP", 8]]);
  const xp: Record<number, (number | null)[]> = { 1: [3], 2: [9], 3: [15], 4: [12, null], 5: [1] };
  const r = weakestRuns([row(1, "GKP"), row(2, "DEF"), row(3, "MID"), row(4, "MID"), row(5, "MID", "sub")], (x) => xp[x.id], bars);
  assert.deepEqual(r.map((w) => [w.id, w.gap]), [[4, -8], [3, -5], [2, -1]]);
});

test("no bar or no projections → skipped", () => {
  assert.deepEqual(weakestRuns([row(2, "DEF")], () => [1], new Map()), []);
  assert.deepEqual(weakestRuns([row(2, "DEF")], () => [null], new Map([["DEF", 5]])), []);
});
