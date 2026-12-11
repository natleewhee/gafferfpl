import { test } from "node:test";
import assert from "node:assert/strict";
import { toneOf } from "@/lib/delta";

test("more points is good, a bigger rank number is bad, nothing is flat", () => {
  assert.equal(toneOf(6.7), "up");
  assert.equal(toneOf(-15.6), "down");
  assert.equal(toneOf(0), "flat");
  assert.equal(toneOf(NaN), "flat");
  // rank: going from 151k to 242k is a change of +91k in the number, which is bad
  assert.equal(toneOf(91_000, "lower"), "down");
  assert.equal(toneOf(-20_000, "lower"), "up");
});
