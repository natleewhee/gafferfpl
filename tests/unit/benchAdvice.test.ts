import { test } from "node:test";
import assert from "node:assert/strict";
import { benchAdvice } from "../../src/lib/benchAdvice.ts";

/* The bench line on At a glance's Watch row. */

type Opts = { xp?: [number, number, number]; starterChance?: number | null; subChance?: number | null };
function forecast({ xp = [3, 2, 1], starterChance = null, subChance = null }: Opts) {
  const p = (id: number, position: string, chance: number | null = null) => ({
    id, webName: `P${id}`, position,
    availability: { status: chance == null ? "a" : "d", chance, news: "" },
  });
  return {
    targetGameweek: 19,
    squad: {
      players: [p(1, "GKP"), p(2, "DEF", starterChance), p(12, "GKP"), p(13, "DEF", subChance), p(14, "MID"), p(15, "FWD")],
      startingXi: [1, 2],
      bench: [12, 13, 14, 15],
      yourBench: [12, 13, 14, 15],
    },
    upcoming: [{ gameweek: 19, players: [13, 14, 15].map((id, i) => ({ id, projectedPoints: xp[i], minutesRisk: false })) }],
  } as unknown as Parameters<typeof benchAdvice>[0];
}

test("a bench already in order needs no line", () => {
  assert.equal(benchAdvice(forecast({})), null);
});

test("a stronger sub behind a weaker one is named, with the fix", () => {
  assert.match(benchAdvice(forecast({ xp: [1, 3, 0.5] })) ?? "", /^Put P14 ahead of P13 on your bench \(.+\)$/);
});

test("a doubtful first sub matters only when a starter is a doubt too", () => {
  assert.equal(benchAdvice(forecast({ xp: [3, 0, 0], subChance: 75 })), null);
  assert.match(benchAdvice(forecast({ xp: [3, 0, 0], subChance: 75, starterChance: 50 })) ?? "", /^your likely first sub, P13, is also a doubt/);
});

test("a benched player the model starts is a start, not a bench move", () => {
  const f = forecast({ xp: [1, 5.2, 0.5] });
  f.squad.startingXi = [1, 14];
  assert.equal(benchAdvice(f), "Start P14, on your bench last week (5.2 xP)");
});
