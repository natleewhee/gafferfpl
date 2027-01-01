import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildLivePayload, buildTracker } from "../../src/lib/liveBlend.ts";
import { fixturesFromSnapshots } from "../../scripts/reconcile-from-snapshots.mjs";

/* The app's live score for a FINISHED gameweek must equal FPL's own figure.
 * Every finished week in the committed snapshots is checked, built fresh by
 * scripts/reconcile-from-snapshots.mjs, so a new week is checked the day its
 * data lands. Saved files in tests/fixtures/reconcile add other weeks or teams
 * (`node scripts/capture-reconcile.mjs <team> <gw>`). */
const dir = join(import.meta.dirname, "..", "fixtures", "reconcile");
const saved: { name: string; fixture: unknown }[] = (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : []).map(
  (name) => ({ name, fixture: JSON.parse(readFileSync(join(dir, name), "utf8")) }),
);
// every finished week in the committed snapshots, built fresh (a new week, a hit or a double is
// checked the day its data lands); a saved file for the same week gives way to it
const fresh: { name: string; fixture: unknown }[] = fixturesFromSnapshots(join(import.meta.dirname, "..", ".."));
const freshNames = new Set(fresh.map((f) => f.name));
const all = [...fresh, ...saved.filter((f) => !freshNames.has(f.name))];

if (all.length === 0) {
  test("reconciliation with FPL (no fixtures captured yet)", { skip: "run scripts/capture-reconcile.mjs" }, () => {});
}

for (const { name, fixture } of all) {
  test(`reconciles with FPL: ${name}`, () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = fixture as any;
    const payload = buildLivePayload({
      bootstrap: d.bootstrap,
      live: d.live,
      fixtures: d.fixtures,
      picks: d.picks,
      inputs: { componentXpByElement: {}, parMargin: 0, marginProvisional: true, parBuffer: 0, parBufferProvisional: 0, rankCalibration: null },
      gameweek: d.gameweek,
      now: "2099-01-01T00:00:00Z",
    });
    const view = buildTracker(payload, null);
    const gross = view.rows.filter((r) => r.inLineup).reduce((s, r) => s + r.pointsSoFar, 0);
    const fpl = d.picks.entry_history.points;
    const hit = view.hit;
    // Which side of the hit FPL's `points` sits on is what this test settles.
    assert.ok(
      gross === fpl || gross - hit === fpl,
      `computed ${gross} (hit ${hit}) vs FPL points ${fpl}`,
    );
  });
}
