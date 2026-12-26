import { test } from "node:test";
import assert from "node:assert/strict";
import { benchOrderFix, type BenchPlayer } from "@/lib/benchOrder";

const p = (id: number, xp: number | null, minutesRisk = false, chance: number | null = null): BenchPlayer => ({ id, webName: `P${id}`, xp, minutesRisk, chance });

test("a clearly stronger sub behind a weaker one is flagged, with the reason", () => {
  const fix = benchOrderFix([p(1, 2.0, true), p(2, 3.84), p(3, 2.55, true)])!;
  assert.equal(fix.ahead.id, 1);
  assert.equal(fix.behind.id, 2);
  assert.equal(fix.reason, "3.8 xP vs 2.0; P1 is a minutes risk");
});

test("a minutes risk ahead of an equal-or-better safe sub is flagged even under the xP gap", () => {
  const fix = benchOrderFix([p(1, 3.0, false, 50), p(2, 3.2)])!;
  assert.equal(fix.behind.id, 2);
  assert.equal(fix.reason, "P1 is a minutes risk");
});

test("a sensible order, a coin-flip gap, or missing projections → nothing to flag", () => {
  assert.equal(benchOrderFix([p(1, 3.8), p(2, 2.0, true), p(3, 1.5)]), null);
  assert.equal(benchOrderFix([p(1, 3.0), p(2, 3.3)]), null);
  assert.equal(benchOrderFix([p(1, null), p(2, 5)]), null);
  assert.equal(benchOrderFix([]), null);
});
