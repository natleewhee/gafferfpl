import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* buildEoGroups: Overall comes from data/eo/overall-gw{N}.json (a random sample, real EO) when it exists,
 * otherwise from bootstrap selected_by_percent flagged as a proxy. The files live under the working directory. */

const tmp = mkdtempSync(join(tmpdir(), "eo-groups-"));
const dir = join(tmp, "data", "eo");
mkdirSync(dir, { recursive: true });
process.chdir(tmp);

const top1kFile = join(dir, "top1k-gw12.json");
const overallFile = join(dir, "overall-gw12.json");
const top1k = { gw: 12, asOf: "2026-12-05T11:00:00Z", n: 1000, eo: { "1": 150, "3": 20 } };
const sample = { gw: 12, asOf: "2026-12-05T11:30:00Z", n: 497, eo: { "1": 45.5, "2": 90.2, "4": 0.5 }, captainPct: { "2": 30.1 }, avgHit: 0.25 };
const bootstrap = { elements: [
  { id: 1, web_name: "Salah", selected_by_percent: "40.0" },
  { id: 2, web_name: "Palmer", selected_by_percent: "25.0" },
  { id: 3, web_name: "Haaland", selected_by_percent: "60.0" },
  { id: 4, web_name: "Obscure", selected_by_percent: "0.02" },
] };

beforeEach(() => {
  rmSync(top1kFile, { force: true });
  rmSync(overallFile, { force: true });
});

test("Overall comes from the sample file: real EO, no proxy flag, with n, asOf, captains and hits", async () => {
  const { buildEoGroups } = await import("../../src/lib/eoGroups.ts");
  writeFileSync(overallFile, JSON.stringify(sample));
  const g = buildEoGroups(12, bootstrap)!;
  assert.deepEqual(g.overall, {
    id: "overall", label: "Overall", gameweek: 12, n: 497, asOf: "2026-12-05T11:30:00Z",
    eo: sample.eo, captainPct: sample.captainPct, avgHit: 0.25,
  });
  assert.equal(g.overall!.proxy, undefined);
  assert.equal(g.top1k, undefined);
});

test("with no sample file Overall falls back to the selected_by_percent proxy", async () => {
  const { buildEoGroups } = await import("../../src/lib/eoGroups.ts");
  const g = buildEoGroups(12, bootstrap)!;
  assert.equal(g.overall!.proxy, true);
  assert.equal(g.overall!.n, 0);
  assert.deepEqual(g.overall!.eo, { "1": 40, "2": 25, "3": 60 }); // 0.02 is under the floor
});

test("an unusable sample (malformed, wrong gameweek or n of 0) falls back to the proxy", async () => {
  const { buildEoGroups } = await import("../../src/lib/eoGroups.ts");
  for (const body of ["{nope", JSON.stringify({ ...sample, gw: 99 }), JSON.stringify({ ...sample, n: 0 })]) {
    writeFileSync(overallFile, body);
    assert.equal(buildEoGroups(12, bootstrap)!.overall!.proxy, true);
  }
});

test("a sample for another gameweek is not used", async () => {
  const { buildEoGroups } = await import("../../src/lib/eoGroups.ts");
  writeFileSync(join(dir, "overall-gw11.json"), JSON.stringify({ ...sample, gw: 11 }));
  assert.equal(buildEoGroups(12, bootstrap)!.overall!.proxy, true);
});

test("both files: top1k and the sampled overall, and names cover players from both", async () => {
  const { buildEoGroups } = await import("../../src/lib/eoGroups.ts");
  writeFileSync(top1kFile, JSON.stringify(top1k));
  writeFileSync(overallFile, JSON.stringify(sample));
  const g = buildEoGroups(12, bootstrap)!;
  assert.equal(g.top1k!.n, 1000);
  assert.equal(g.overall!.n, 497);
  // 3 only in top1k (EO 20), 2 only in the sample (EO 90.2); 4 is under 1% everywhere
  assert.deepEqual(g.names, { "1": "Salah", "2": "Palmer", "3": "Haaland" });
});

test("no files and no usable bootstrap ownership: no groups", async () => {
  const { buildEoGroups } = await import("../../src/lib/eoGroups.ts");
  assert.equal(buildEoGroups(12, { elements: [{ id: 1, web_name: "X", selected_by_percent: "0" }] }), undefined);
});
