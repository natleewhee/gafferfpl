import { test } from "node:test";
import assert from "node:assert/strict";
import { runTargets, type RunTargetPlayer } from "@/lib/runTargets";

const p = (id: number, team: string, perGameweek: number[], price = 6): RunTargetPlayer => ({ id, webName: `P${id}`, team, position: "MID", price, perGameweek });

test("the top player by summed xP over the span, per easy team, in the teams' order", () => {
  const pool = [p(1, "AAA", [5, 5, 0]), p(2, "AAA", [4, 4, 9]), p(3, "BBB", [3, 3, 3]), p(4, "CCC", [9, 9, 9])];
  const r = runTargets(pool, ["BBB", "AAA"], 2);
  assert.deepEqual(r.map((t) => [t.team, t.id]), [["BBB", 3], ["AAA", 1]], "player 2's GW3 haul is outside the span");
  assert.equal(r[1].total, 10);
});

test("a team with nobody expected to score, or no span, gives nothing", () => {
  assert.deepEqual(runTargets([p(1, "AAA", [0, 0])], ["AAA"], 2), []);
  assert.deepEqual(runTargets([p(1, "AAA", [3])], ["AAA"], 0), []);
});

test("players you already own are skipped for the next best on that team", () => {
  const r = runTargets([p(1, "AAA", [9]), p(2, "AAA", [5])], ["AAA"], 1, new Set([1]));
  assert.deepEqual(r.map((t) => t.id), [2]);
});
