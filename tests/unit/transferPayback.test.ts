import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transferPayback, type SquadWeek } from "@/lib/transferPayback";
import { loadTransferPayback } from "@/lib/transferPaybackLoad";

const wk = (gameweek: number, squad: number[], chip: string | null = null, hit = 0): SquadWeek => ({ gameweek, squad, chip, hit });
const pts = (table: Record<number, Record<number, number>>) => (gw: number) => (table[gw] ? new Map(Object.entries(table[gw]).map(([k, v]) => [Number(k), v])) : null);

test("in minus out over the week and the next two, minus the hit", () => {
  const r = transferPayback(
    [wk(1, [1, 2]), wk(2, [1, 3], null, 4)],
    pts({ 2: { 2: 2, 3: 6 }, 3: { 2: 1, 3: 2 }, 4: { 2: 0, 3: 9 }, 5: { 3: 100 } }),
  )!;
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.rows[0].ins, [3]);
  assert.deepEqual(r.rows[0].outs, [2]);
  assert.equal(r.rows[0].inPts, 17, "GW5 is outside the window");
  assert.equal(r.rows[0].outPts, 3);
  assert.equal(r.net, 17 - 3 - 4);
  assert.equal(r.hits, 4);
});

test("Wildcard and Free Hit weeks are left out; the week after a Free Hit compares with the squad before it", () => {
  const r = transferPayback(
    [wk(1, [1, 2]), wk(2, [8, 9], "freehit"), wk(3, [1, 3]), wk(4, [5, 6], "wildcard")],
    pts({ 3: { 2: 1, 3: 5 } }),
  )!;
  assert.deepEqual(r.rows.map((x) => x.gameweek), [3]);
  assert.deepEqual(r.rows[0].outs, [2]);
  assert.equal(r.rows[0].weeks, 1, "only GW3 has points yet");
});

test("no transfers, or no points yet → null", () => {
  assert.equal(transferPayback([wk(1, [1]), wk(2, [1])], pts({})), null);
  assert.equal(transferPayback([wk(1, [1]), wk(2, [2])], pts({})), null);
});

test("the shipped files load, and every counted row has at least one week of points", () => {
  const r = loadTransferPayback("1168513")!;
  assert.ok(r.rows.length > 0);
  for (const row of r.rows) assert.ok(row.weeks >= 1 && row.weeks <= 3 && row.ins.length === row.outs.length);
});

test("loader: no data → null", () => {
  const cwd = process.cwd();
  try {
    process.chdir(mkdtempSync(join(tmpdir(), "tp-")));
    assert.equal(loadTransferPayback("1168513"), null);
  } finally {
    process.chdir(cwd);
  }
});
