import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AFTER_DEADLINE_MS, BEFORE_DEADLINE_MS, OTHERWISE_MS, RETRY_AFTER_MS, rebuildBlocked, rebuildDue } from "@/lib/rebuildDue";

const H = 3_600_000;
const deadline = "2027-01-05T18:00:00Z";
const D = Date.parse(deadline);
const due = (nowH: number, builtH: number) => rebuildDue(D + nowH * H, new Date(D + builtH * H).toISOString(), deadline);

test("due once the deadline has passed and the new squads are public", () => {
  assert.equal(due(1, -1), false);
  assert.equal(due(1.5, -1), true);
});

test("due sooner the closer the deadline is", () => {
  assert.equal(due(-50, -70), false);
  assert.equal(due(-50, -73), true);
  assert.equal(due(-20, -25), false);
  assert.equal(due(-20, -27), true);
  assert.equal(due(-3, -5), false);
  assert.equal(due(-3, -6.5), true);
});

test("no deadline left falls back to the age, and an unreadable build time asks for nothing", () => {
  assert.equal(rebuildDue(D, new Date(D - 23 * H).toISOString(), null), true);
  assert.equal(rebuildDue(D, new Date(D - 10 * H).toISOString(), null), false);
  assert.equal(rebuildDue(D, "", deadline), false);
});

test("waits for a run that is going, still deploying, or has just failed", () => {
  const at = (h: number) => new Date(D - h * H).toISOString();
  assert.equal(rebuildBlocked(D, { status: "running", startedAt: at(0.1), finishedAt: null }), true);
  assert.equal(rebuildBlocked(D, { status: "done", startedAt: at(0.3), finishedAt: at(0.2) }), true);
  assert.equal(rebuildBlocked(D, { status: "done", startedAt: at(3), finishedAt: at(3) }), false);
  assert.equal(rebuildBlocked(D, { status: "failed", startedAt: at(3), finishedAt: at(3) }), true);
  assert.equal(rebuildBlocked(D, { status: "failed", startedAt: at(7), finishedAt: at(7) }), false);
});

test("the limits are the scheduled check's own", () => {
  const py = readFileSync(new URL("../../scripts/rebuild_due.py", import.meta.url), "utf8");
  const [[near, nearAge], [day, dayAge]] = BEFORE_DEADLINE_MS;
  assert.ok(py.includes(`AFTER_DEADLINE = timedelta(minutes=${AFTER_DEADLINE_MS / 60_000})`));
  assert.ok(py.includes(`((timedelta(hours=${near / H}), timedelta(hours=${nearAge / H})), (timedelta(hours=${day / H}), timedelta(hours=${dayAge / H})))`));
  assert.ok(py.includes(`OTHERWISE = timedelta(hours=${OTHERWISE_MS / H})`));
  assert.ok(py.includes(`RETRY_AFTER = timedelta(hours=${RETRY_AFTER_MS / H})`));
});
