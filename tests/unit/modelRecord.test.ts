import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { modelRecord, positionBias, recordVerdict, vsFpl } from "@/lib/modelRecord";
import { loadModelRecord } from "@/lib/modelRecordLoad";

test("skips unscored weeks, totals, mean, wins and ties", () => {
  const r = modelRecord([
    { gameweek: 2, modelPoints: null, baselinePoints: null },
    { gameweek: 4, modelPoints: 50, baselinePoints: 50 },
    { gameweek: 3, modelPoints: 60, baselinePoints: 40 },
    { gameweek: 5, modelPoints: 40, baselinePoints: 50 },
  ])!;
  assert.deepEqual(r.weeks.map((w) => w.gameweek), [3, 4, 5]);
  assert.equal(r.modelTotal, 150);
  assert.equal(r.baselineTotal, 140);
  assert.ok(Math.abs(r.perGw - 10 / 3) < 1e-9);
  assert.equal(r.wins, 1);
  assert.equal(r.ties, 1);
  // deltas 20, 0, -10: sample sd = √((16.67² + 3.33² + 13.33²)/2) = 15.28, se = 8.82
  assert.ok(Math.abs(r.se! - 8.819) < 0.01);
});

test("no scored week → null; one week → no standard error", () => {
  assert.equal(modelRecord([{ gameweek: 1, modelPoints: null, baselinePoints: null }]), null);
  assert.equal(modelRecord([{ gameweek: 1, modelPoints: 5, baselinePoints: 3 }])!.se, null);
});

test("against FPL's projection: only weeks with both figures, mean, wins and error", () => {
  const entries = [
    { gameweek: 16, modelPoints: 60, baselinePoints: 50 },
    { gameweek: 17, modelPoints: 49, baselinePoints: 42, fplPoints: 48 },
    { gameweek: 18, modelPoints: 57, baselinePoints: 47, fplPoints: 45 },
    { gameweek: 19, modelPoints: 40, baselinePoints: 45, fplPoints: null },
  ];
  const v = vsFpl(entries)!;
  assert.equal(v.weeks, 2);
  assert.equal(v.perGw, 6.5);
  assert.equal(v.wins, 2);
  // deltas 1 and 12: sd 7.78, se 5.5
  assert.ok(Math.abs(v.se! - 5.5) < 1e-9);
  assert.deepEqual(modelRecord(entries)!.vsFpl, v);
  assert.equal(vsFpl([{ gameweek: 3, modelPoints: 50, baselinePoints: 40 }]), null);
  assert.equal(vsFpl([{ gameweek: 3, modelPoints: 50, baselinePoints: 40, fplPoints: 45 }])!.se, null);
});

test("verdict follows how many standard errors the edge is from zero", () => {
  const mk = (deltas: number[]) => modelRecord(deltas.map((d, i) => ({ gameweek: i + 1, modelPoints: 50 + d, baselinePoints: 50 })))!;
  assert.match(recordVerdict(mk([1, 2])), /Too few weeks/);
  assert.match(recordVerdict(mk([10, 12, 8, 11, 9])), /probably better than the baseline/);
  assert.match(recordVerdict(mk([5, -3, 4, -2, 1])), /noise|leaning/);
  assert.match(recordVerdict(mk([-10, -12, -8, -11])), /below zero/);
});

test("the shipped record: matches running.json's own summary", () => {
  const file = JSON.parse(readFileSync(join(process.cwd(), "data", "record", "running.json"), "utf8"));
  const r = loadModelRecord()!;
  assert.equal(r.weeks.length, file.summary.gameweeksScored);
  assert.equal(r.modelTotal, file.summary.modelTotal);
  assert.equal(r.baselineTotal, file.summary.baselineTotal);
  assert.ok(Math.abs(r.perGw - file.summary.pooledDeltaPerGw) < 0.01);
});

test("loader: missing or malformed file → null", () => {
  const dir = mkdtempSync(join(tmpdir(), "rec-"));
  const cwd = process.cwd();
  try {
    process.chdir(dir);
    assert.equal(loadModelRecord(), null);
    mkdirSync(join(dir, "data", "record"), { recursive: true });
    writeFileSync(join(dir, "data", "record", "running.json"), '{"entries": "nope"}');
    assert.equal(loadModelRecord(), null);
    writeFileSync(join(dir, "data", "record", "running.json"), "{not json");
    assert.equal(loadModelRecord(), null);
  } finally {
    process.chdir(cwd);
  }
});

test("position bias: players regular the week before only, actual minus projected, with a standard error", () => {
  const rows = [
    ...Array.from({ length: 40 }, (_, i) => ({ position: "MID", projected: 4, actual: i % 2 ? 2 : 4, regular: true })), // −1 mean
    ...Array.from({ length: 40 }, () => ({ position: "MID", projected: 1, actual: 9, regular: false })), // not regular: ignored
    ...Array.from({ length: 10 }, () => ({ position: "FWD", projected: 5, actual: 5, regular: true })), // too few: left out
  ];
  const b = positionBias(rows);
  assert.deepEqual(b.map((x) => x.position), ["MID"]);
  assert.equal(b[0].n, 40);
  assert.ok(Math.abs(b[0].bias - -1) < 1e-9);
  assert.equal(b[0].projected, 4);
  assert.equal(b[0].actual, 3);
  assert.ok(b[0].se > 0.1 && b[0].se < 0.2);
});

test("the shipped record carries a position bias for all four positions", () => {
  const r = loadModelRecord()!;
  assert.deepEqual(r.bias!.map((x) => x.position), ["GKP", "DEF", "MID", "FWD"]);
  for (const x of r.bias!) assert.ok(x.n >= 30);
});
