import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ERROR_LOG_MAX, ERROR_MESSAGE_MAX, clearErrors, recentErrors, recordError } from "../../src/lib/errorLog.ts";

beforeEach(clearErrors);

test("starts empty", () => assert.deepEqual(recentErrors(), []));

test("keeps the last 5, newest first", () => {
  for (let i = 1; i <= 7; i += 1) recordError("live", `error ${i}`, i * 1000);
  const got = recentErrors();
  assert.equal(ERROR_LOG_MAX, 5);
  assert.deepEqual(got.map((e) => e.message), ["error 7", "error 6", "error 5", "error 4", "error 3"]);
  assert.deepEqual(got[0], { at: 7000, source: "live", message: "error 7" });
});

test("the same error straight away refreshes the time instead of adding a copy", () => {
  recordError("live", "FPL down", 1000);
  recordError("live", "FPL down", 61_000);
  recordError("live", "FPL down", 121_000);
  assert.deepEqual(recentErrors(), [{ at: 121_000, source: "live", message: "FPL down" }]);
  recordError("recap", "FPL down", 130_000); // another source is its own entry
  recordError("live", "FPL down", 140_000); // not straight away: a new entry
  assert.equal(recentErrors().length, 3);
});

test("long and multi-line messages are tidied and cut", () => {
  recordError("scenarios", `a\n  b ${"x".repeat(500)}`);
  const [e] = recentErrors();
  assert.ok(e.message.startsWith("a b x"));
  assert.equal(e.message.length, ERROR_MESSAGE_MAX);
});

test("the returned list is a copy", () => {
  recordError("live", "x");
  recentErrors()[0].message = "changed";
  assert.equal(recentErrors()[0].message, "x");
});
