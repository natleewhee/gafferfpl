import { test } from "node:test";
import assert from "node:assert/strict";
import { duePoll, pollDelayMs } from "../../src/lib/pollBackoff.ts";

test("60 s until the third failure in a row, then 2 min, then 5 min", () => {
  assert.deepEqual([0, 1, 2].map(pollDelayMs), [60_000, 60_000, 60_000]);
  assert.deepEqual([3, 4].map(pollDelayMs), [120_000, 120_000]);
  assert.deepEqual([5, 6, 50].map(pollDelayMs), [300_000, 300_000, 300_000]);
});

test("a 60 s timer polls on every firing when healthy", () => {
  assert.equal(duePoll(0, 60_000), true);
  assert.equal(duePoll(2, 59_900), true); // timer drift
});

test("at 2 min every second firing polls, at 5 min every fifth", () => {
  assert.equal(duePoll(3, 60_000), false);
  assert.equal(duePoll(3, 120_001), true);
  assert.equal(duePoll(5, 240_000), false);
  assert.equal(duePoll(5, 300_000), true);
});
