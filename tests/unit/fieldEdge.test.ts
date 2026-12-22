import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fieldEdge, normalCdf, signed, type FieldNext } from "@/lib/fieldEdge";
import { loadFieldNext } from "@/lib/fieldNextLoad";
import type { Forecast } from "@/lib/snapshots";

const next: FieldNext = {
  eoGw: 16,
  gw: 17,
  n: 1000,
  players: [
    { id: 1, webName: "Template", eo: 150, xp: 6 }, // the field's captain, mostly
    { id: 2, webName: "Popular", eo: 60, xp: 5 },
    { id: 3, webName: "Rare", eo: 5, xp: 4 },
  ],
};
const xpOf = (id: number) => ({ 1: 6, 2: 5, 3: 4, 4: 3 })[id] ?? null;
const nameOf = (id: number) => `#${id}`;

test("the edge is your XI's xP minus the field's EO-weighted xP", () => {
  // you: Template (C) 12 + Rare 4 + an unowned 3 = 19; field: 1.5×6 + 0.6×5 + 0.05×4 = 12.2
  const e = fieldEdge(next, [1, 3, 4], 1, xpOf, nameOf);
  assert.ok(Math.abs(e.mine - 19) < 1e-9);
  assert.ok(Math.abs(e.field - 12.2) < 1e-9);
  assert.ok(Math.abs(e.edge - 6.8) < 1e-9);
  // the threat is the popular player you don't have; the edges are what you own beyond the field
  assert.deepEqual(e.threats.map((r) => [r.webName, Math.round(r.share * 10) / 10]), [["Popular", -3]]);
  // Rare first; the two worth +3 tie, in either order
  assert.deepEqual(e.edges[0].webName, "Rare");
  assert.deepEqual(
    e.edges.slice(1).map((r) => [r.webName, Math.round(r.share * 10) / 10]).sort(),
    [["#4", 3], ["Template", 3]],
  );
});

test("a hit comes off your side; the shares still sum to the edge", () => {
  const e = fieldEdge(next, [2, 3], 2, xpOf, nameOf, 4);
  const shares = [...e.threats, ...e.edges].reduce((s, r) => s + r.share, 0);
  assert.ok(Math.abs(e.edge - (shares - 4)) < 0.11); // rows under ±0.05 are left out of the lists
});

test("signed numbers use a real minus", () => {
  assert.equal(signed(0.94), "+0.9");
  assert.equal(signed(-1.75), "−1.8");
  assert.equal(signed(1.75), "+1.8");
  assert.equal(signed(0.01), "±0.0");
});

test("the chance of beating the field: an even edge is a coin flip, more edge more chance", () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normalCdf(1.96) - 0.975) < 1e-4);
  assert.ok(Math.abs(normalCdf(-1) - 0.1587) < 1e-4);
  const a = fieldEdge(next, [1, 2], 1, xpOf, nameOf); // the template: you track the field
  const b = fieldEdge(next, [1, 3], 1, xpOf, nameOf); // a differential instead of the popular one
  assert.ok(a.sd < b.sd, "a differential widens the swing");
  assert.ok(a.pBeat > 0 && a.pBeat < 1);
});

test("last week's Triple Captain comes off the most-captained player, and the rest scales to 1,200%", () => {
  const dir = mkdtempSync(join(tmpdir(), "field-"));
  mkdirSync(join(dir, "data", "eo"), { recursive: true });
  writeFileSync(
    join(dir, "data", "eo", "top1k-gw16.json"),
    JSON.stringify({ gw: 16, asOf: "2026-12-19T15:00:00Z", n: 1000, eo: { "1": 200, "2": 1010 }, captainPct: { "1": 90, "2": 10 }, chips: { "3xc": 10 }, avgHit: 0.4 }),
  );
  const fc = { targetGameweek: 17, pool: [ { id: 1, webName: "Cap", perGameweek: [7] }, { id: 2, webName: "Rest", perGameweek: [4] } ] } as unknown as Forecast;
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    const f = loadFieldNext(fc)!;
    const cap = f.players.find((p) => p.id === 1)!;
    const rest = f.players.find((p) => p.id === 2)!;
    // 200 − 10 = 190, then ×(1200 / 1200) = 190; the rest 1010 × 1 = 1010
    assert.ok(Math.abs(cap.eo - 190) < 1e-9);
    assert.ok(Math.abs(cap.eo + rest.eo - 1200) < 1e-9);
    assert.equal(f.avgHit, 0.4);
    assert.equal(f.eoGw, 16);
  } finally {
    process.chdir(cwd);
  }
});
