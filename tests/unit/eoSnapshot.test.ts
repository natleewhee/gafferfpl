import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* loadEo reads data/eo/top1k-gw{N}.json under the working directory; point the process at a temp dir. */

const tmp = mkdtempSync(join(tmpdir(), "eo-snapshot-"));
const dir = join(tmp, "data", "eo");
mkdirSync(dir, { recursive: true });
const good = { gw: 12, asOf: "2026-12-05T11:00:00Z", n: 998, eo: { "1": 55.5, "2": 210.1 }, captainPct: { "2": 61.2 }, avgHit: 0.8 };
writeFileSync(join(dir, "top1k-gw12.json"), JSON.stringify(good));
writeFileSync(join(dir, "top1k-gw13.json"), "{not json");
writeFileSync(join(dir, "top1k-gw14.json"), JSON.stringify({ gw: 14, asOf: "x", n: 1000 })); // no eo
writeFileSync(join(dir, "top1k-gw15.json"), JSON.stringify({ ...good, gw: 15, eo: { "1": "high" } }));
writeFileSync(join(dir, "top1k-gw16.json"), JSON.stringify({ ...good, gw: 99 })); // gw does not match the file name
writeFileSync(join(dir, "top1k-gw17.json"), JSON.stringify({ ...good, gw: 17, chips: { "3xc": 4 }, benchOwn: { "1": 3 } }));
const overall = { gw: 12, asOf: "2026-12-05T11:30:00Z", n: 498, eo: { "1": 40.2, "2": 120.4 }, captainPct: { "2": 33.1 }, avgHit: 0.3 };
writeFileSync(join(dir, "overall-gw12.json"), JSON.stringify(overall));
writeFileSync(join(dir, "overall-gw13.json"), "{not json");
writeFileSync(join(dir, "overall-gw16.json"), JSON.stringify({ ...overall, gw: 99 }));
process.chdir(tmp);

test("a well-formed file is returned as written", async () => {
  const { loadEo } = await import("../../src/lib/eoSnapshot.ts");
  assert.deepEqual(loadEo(12), good);
  assert.deepEqual(loadEo(17)?.chips, { "3xc": 4 });
});

test("a missing file is null", async () => {
  const { loadEo } = await import("../../src/lib/eoSnapshot.ts");
  assert.equal(loadEo(11), null);
});

test("unparseable or wrongly shaped files are null", async () => {
  const { loadEo } = await import("../../src/lib/eoSnapshot.ts");
  for (const gw of [13, 14, 15, 16]) assert.equal(loadEo(gw), null, `gw${gw}`);
});

test("a bad gameweek number is null, not a path lookup", async () => {
  const { loadEo } = await import("../../src/lib/eoSnapshot.ts");
  for (const gw of [0, -1, 1.5, NaN]) assert.equal(loadEo(gw), null);
});

test("loadOverallEo reads overall-gw{N}.json, not the top 1k file", async () => {
  const { loadOverallEo, loadEo } = await import("../../src/lib/eoSnapshot.ts");
  assert.deepEqual(loadOverallEo(12), overall);
  assert.deepEqual(loadEo(12), good); // the old call still reads the top 1k file
});

test("loadOverallEo is null for missing, unparseable, mismatched files and bad gameweeks", async () => {
  const { loadOverallEo } = await import("../../src/lib/eoSnapshot.ts");
  for (const gw of [11, 13, 16, 17, 0, -1, 1.5, NaN]) assert.equal(loadOverallEo(gw), null, `gw${gw}`);
});
