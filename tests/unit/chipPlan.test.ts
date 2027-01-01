import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assignChips, chipPlan, chipPlanText, freeHitGains, standoutGains, wildcardGains } from "@/lib/chipPlan";
import type { Forecast, PlanWeek } from "@/lib/snapshots";

const planWeek = (targetGw: number, weekXp: number, hitCost = 0): PlanWeek =>
  ({ targetGw, feasible: true, weekXp, hitCost, squad: [], xi: [], transfersIn: [], transfersOut: [], ftBefore: 1, ftAfter: 1, bankAfter: 0 }) as PlanWeek;

test("Free Hit gain is measured over your current XI, in every week the forecast prices", () => {
  const weeks = [17, 18, 19].map((gameweek, i) => ({ gameweek, freeHitPoints: 65, keepPoints: 58 - i, gain: 7 + i }));
  assert.deepEqual(freeHitGains(weeks), [7, 8, 9].map((gain, i) => ({ gameweek: 17 + i, gain, note: "over your current XI" })));
});

test("a hit the transfer plan takes this week doesn't make this week the Free Hit's", () => {
  // the plan pays 8 now for players who pay back later; the blank is in GW37
  const fc = secondHalf(34, ["freehit"], [7, 7, 7, 7, 7], [9, 9, 9, 9, 9], [5, 4, 4, 20, 4]);
  fc.scenarios!.plan = [34, 35, 36, 37, 38].map((g) => planWeek(g, g === 37 ? 75 : 60, g === 34 ? 8 : 0));
  assert.deepEqual(chipPlan(fc).map((a) => [a.chip, a.gameweek, a.gain]), [["freehit", 37, 20]]);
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

const open = (name: string, expiresGw = 19) => ({ name, window: { start: 1, stop: expiresGw }, used: false, availableNow: true, expiresGw });
const upcoming = [19, 20, 21, 22, 23].map((gameweek) => ({
  gameweek, points: 60, startingXi: [1], bench: [2], captainId: 1, viceCaptainId: null,
  players: [{ id: 1, projectedPoints: 8 }, { id: 2, projectedPoints: 5 }],
}));
const team = (chips: unknown[], wildcardNet: number, plan = [19, 20, 21, 22, 23].map((g) => planWeek(g, 60))) =>
  ({ chips, targetGameweek: 19, upcoming, scenarios: { plan, wildcard: { "5": { netPoints: wildcardNet } } } }) as unknown as Forecast;

test("an expiring Wildcard is in the plan, and takes the last week from a chip worth less", () => {
  const plan = chipPlan(team([open("wildcard"), open("3xc"), open("bboost")], 320));
  assert.deepEqual(plan.map((a) => [a.chip, a.gameweek, a.gain]), [["wildcard", 19, 20]]);
  assert.equal(chipPlanText(plan), "Wildcard GW19 (+20.0 over 5 GWs)");
  // a squad already close to the best rebuild plays the Triple Captain instead
  assert.deepEqual(chipPlan(team([open("wildcard"), open("3xc")], 303)).map((a) => a.chip), ["3xc"]);
  // one that runs past the forecast isn't planned
  assert.deepEqual(chipPlan(team([open("wildcard", 38)], 320)), []);
});

test("a Wildcard's gain needs the plan's same five gameweeks, and counts the plan's hits", () => {
  const plan = [19, 20, 21, 22, 23].map((g) => planWeek(g, 60, g === 19 ? 4 : 0));
  const wildcard = { "5": { netPoints: 320 } } as never;
  assert.deepEqual(wildcardGains(wildcard, plan, 19, 20).map((g) => [g.gameweek, g.gain]), [[19, 24], [20, 24]]);
  assert.deepEqual(wildcardGains(wildcard, plan.slice(0, 4), 19, 19), []);
  assert.deepEqual(wildcardGains(null, plan, 19, 19), []);
});

/** a second-half team at `target`: the chips run to GW38, the captain and bench score as given per week */
const secondHalf = (target: number, chips: string[], cap: number[], bench: number[], freeHit: number[] = []) =>
  ({
    chips: chips.map((c) => ({ name: c, window: { start: 20, stop: 38 }, used: false, availableNow: true, expiresGw: 38 })),
    targetGameweek: target,
    upcoming: cap.map((c, i) => ({
      gameweek: target + i, points: 60, startingXi: [1], bench: [2], captainId: 1, viceCaptainId: null,
      players: [{ id: 1, projectedPoints: c }, { id: 2, projectedPoints: bench[i] }],
    })),
    scenarios: {
      plan: cap.map((_, i) => planWeek(target + i, 60)),
      freeHitWeeks: freeHit.map((g, i) => ({ gameweek: target + i, freeHitPoints: 60 + g, keepPoints: 60, gain: g })),
      wildcard: { "5": { netPoints: 320 } },
    },
  }) as unknown as Forecast;
const ALL = ["wildcard", "freehit", "bboost", "3xc"];

test("GW20, ordinary weeks ahead: every new chip is held, the Wildcard included", () => {
  // the captain, bench and Free Hit numbers of the 31 Dec data, forecast for GW20
  const fc = secondHalf(20, ALL, [6.8, 7.8, 6.8, 6.1, 7.4], [12.5, 13.8, 12.8, 14.1, 12.5], [4, 6.6, 5, 4.8, 4.2]);
  assert.deepEqual(chipPlan(fc), []);
});

test("a double or blank gameweek in sight is planned, each chip in its own week", () => {
  const fc = secondHalf(22, ALL, [6.8, 7, 12.4, 6.1, 5], [9, 9, 9.5, 9, 3], [4, 3, 13, 4, 30]);
  assert.deepEqual(chipPlan(fc).map((a) => [a.chip, a.gameweek]), [["3xc", 24], ["freehit", 26]]);
});

test("standout weeks are measured against the typical week, and a lone week can't stand out", () => {
  const g = (...v: number[]) => v.map((gain, i) => ({ gameweek: 20 + i, gain }));
  assert.deepEqual(standoutGains("3xc", g(6, 6, 8, 7.9, 5)).map((w) => w.gameweek), [22]);
  assert.deepEqual(standoutGains("freehit", g(4, 4, 11.9, 12)).map((w) => w.gameweek), []);
  assert.deepEqual(standoutGains("freehit", g(4, 4, 4, 11.9, 12)).map((w) => w.gameweek), [24]);
  assert.deepEqual(standoutGains("3xc", g(20)), []);
  assert.deepEqual(standoutGains("wildcard", g(1, 1, 40)), []);
});

test("from GW34 the last week is in sight: all four chips get a week, no standout needed", () => {
  const fc = secondHalf(34, ALL, [7, 7.1, 7, 7, 7], [9, 9, 9.2, 9, 9], [4, 4, 4, 5, 4]);
  const plan = chipPlan(fc);
  assert.deepEqual(plan.map((a) => a.chip).sort(), ["3xc", "bboost", "freehit", "wildcard"]);
  // a Wildcard keeps less of its gain each week it waits, so it goes first
  assert.deepEqual([plan[0].chip, plan[0].gameweek, plan[0].gain], ["wildcard", 34, 20]);
});

test("a Wildcard near the end of the season is priced over the weeks that are left", () => {
  const plan = [36, 37, 38, 39, 40].map((g) => planWeek(g, g > 38 ? 0 : 60)); // the forecast pads past GW38 with zeros
  const gains = wildcardGains({ "5": { netPoints: 192 } } as never, plan, 36, 38);
  assert.deepEqual(gains.map((g) => [g.gameweek, g.gain, g.gws]), [[36, 12, 3], [37, 8, 2], [38, 4, 1]]);
});
