import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assignChips, chipPlan, chipPlanText, freeHitGains } from "@/lib/chipPlan";
import type { Forecast, PlanWeek } from "@/lib/snapshots";

const planWeek = (targetGw: number, weekXp: number, hitCost = 0): PlanWeek =>
  ({ targetGw, feasible: true, weekXp, hitCost, squad: [], xi: [], transfersIn: [], transfersOut: [], ftBefore: 1, ftAfter: 1, bankAfter: 0 }) as PlanWeek;

test("Free Hit gain is measured over the free-transfer plan's net points; weeks it doesn't reach are dropped", () => {
  const g = freeHitGains(
    [
      { gameweek: 17, freeHitPoints: 64.94, keepPoints: 57.92, gain: 7.02 },
      { gameweek: 18, freeHitPoints: 65, keepPoints: 58, gain: 7 },
      { gameweek: 19, freeHitPoints: 70, keepPoints: 65, gain: 5 },
    ],
    [planWeek(17, 60.61), planWeek(18, 64, 4)],
  );
  assert.ok(Math.abs(g[0].gain - 4.33) < 1e-9);
  assert.equal(g[0].note, "over your best free-transfer plan");
  assert.ok(Math.abs(g[1].gain - 5) < 1e-9, "a hit in the plan week counts against the plan");
  assert.equal(g.length, 2, "GW19 is past the plan: dropped, not measured over the current XI");
  const noPlan = freeHitGains([{ gameweek: 17, freeHitPoints: 64.94, keepPoints: 57.92, gain: 7.02 }], null);
  assert.deepEqual(noPlan, [{ gameweek: 17, gain: 7.02, note: "over your current XI" }]);
});

test("chips get different weeks, maximising the total, even when both prefer the same week", () => {
  const plan = assignChips([
    { chip: "freehit", expiresGw: 19, gains: [{ gameweek: 17, gain: 4.3 }, { gameweek: 18, gain: 4.8 }, { gameweek: 19, gain: 2.4 }] },
    { chip: "3xc", expiresGw: 19, gains: [{ gameweek: 17, gain: 7.4 }, { gameweek: 18, gain: 7.2 }, { gameweek: 19, gain: 8.3 }] },
  ]);
  assert.deepEqual(plan.map((a) => [a.chip, a.gameweek]), [["freehit", 18], ["3xc", 19]]);
  const clash = assignChips([
    { chip: "freehit", expiresGw: 19, gains: [{ gameweek: 19, gain: 9 }, { gameweek: 18, gain: 1 }] },
    { chip: "3xc", expiresGw: 19, gains: [{ gameweek: 19, gain: 8 }, { gameweek: 18, gain: 7.9 }] },
  ]);
  assert.notEqual(clash[0].gameweek, clash[1].gameweek);
  assert.equal(clash.reduce((t, a) => t + a.gain, 0), 9 + 7.9);
});

test("a chip past its expiry week, or with no positive week, is left out", () => {
  const plan = assignChips([
    { chip: "bboost", expiresGw: 18, gains: [{ gameweek: 19, gain: 12 }] },
    { chip: "3xc", expiresGw: 19, gains: [{ gameweek: 19, gain: 0 }] },
  ]);
  assert.deepEqual(plan, []);
});

test("the shipped forecast: one week per expiring chip, never two on one week, and readable text", () => {
  const dir = join(process.cwd(), "data", "forecast");
  const f = readdirSync(dir).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(dir, f), "utf8")) as Forecast;
  const plan = chipPlan({ ...fc, squadPlayers: fc.squad.players });
  const weeks = plan.map((a) => a.gameweek);
  assert.equal(new Set(weeks).size, weeks.length);
  for (const a of plan) assert.ok(a.gameweek <= a.expiresGw && a.gain > 0);
  if (plan.length) assert.match(chipPlanText(plan), /GW\d+ \(\+\d+\.\d/);
});
