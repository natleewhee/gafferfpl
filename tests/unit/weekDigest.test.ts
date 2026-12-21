import { test } from "node:test";
import assert from "node:assert/strict";
import { bestTransfer, transferSentence } from "@/lib/weekDigest";
import type { Forecast } from "@/lib/snapshots";

const p = (webName: string) => ({ webName }) as never;
const sc = (out: string[], inn: string[], netPoints: number, hitCost = 0) =>
  ({ transfersOut: out.map(p), transfersIn: inn.map(p), netPoints, hitCost }) as never;
const fc = (week: unknown[]) => ({ scenarios: { byHorizon: { "1": week } } }) as unknown as Forecast;

test("the gain is measured against rolling the transfer, not the XI's whole total", () => {
  const t = bestTransfer(fc([sc(["Calafiori", "Tavernier"], ["Branthwaite", "Barnes"], 60.27), sc(["Calafiori"], ["Hill"], 59.5), sc([], [], 58.1)]));
  assert.equal(t.kind, "move");
  if (t.kind !== "move") return;
  assert.ok(Math.abs(t.gain! - 2.17) < 1e-9);
  assert.equal(
    transferSentence(t),
    "Best move: Calafiori, Tavernier → Branthwaite, Barnes (+2.2 pts on rolling it · 60.3 projected)",
  );
});

test("without a roll among the scenarios there is no gain to claim, only the projection", () => {
  const t = bestTransfer(fc([sc(["A"], ["B"], 61, 4)]));
  assert.equal(transferSentence(t), "Best move: A → B (61.0 projected, after a −4 hit)");
});

test("rolling first, or no scenarios at all", () => {
  assert.deepEqual(bestTransfer(fc([sc([], [], 58)])), { kind: "roll" });
  assert.deepEqual(bestTransfer(fc([])), { kind: "none" });
});
