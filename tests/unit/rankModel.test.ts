import { test } from "node:test";
import assert from "node:assert/strict";
import { holdMargin, rankAfter } from "../../src/lib/rankModel.ts";

test("scoring the hold margin keeps the rank; more climbs, less falls", () => {
  for (const rank of [5_000, 190_000, 2_000_000, 8_000_000]) {
    const hold = holdMargin(rank);
    assert.ok(Math.abs(rankAfter(rank, hold, 19) - rank) <= 1);
    assert.ok(rankAfter(rank, hold + 10, 19) < rank);
    assert.ok(rankAfter(rank, hold - 10, 19) > rank);
  }
});

test("a better rank needs a bigger lead over the average, and a late week moves it less", () => {
  assert.ok(holdMargin(50_000) > holdMargin(500_000));
  assert.ok(holdMargin(9_000_000) < 0);
  assert.ok(rankAfter(200_000, 40, 30) > rankAfter(200_000, 40, 10));
});

test("real weeks it was fitted near: GW15-18 of one team", () => {
  for (const [gw, before, delta, after] of [[15, 241_954, 17, 193_414], [17, 266_289, 18, 183_365], [18, 183_365, 15, 189_759]]) {
    assert.ok(Math.abs(Math.log(rankAfter(before, delta, gw) / after)) < 0.35, `GW${gw}`);
  }
});

test("the extremes stay inside the game", () => {
  assert.ok(rankAfter(1, 80, 19) >= 1);
  assert.ok(rankAfter(11_500_000, -60, 5) <= 11_500_000);
});
