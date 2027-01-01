import { test } from "node:test";
import assert from "node:assert/strict";
import { recentPoints } from "@/lib/form";

const gw = (gameweek: number | null, points: number | null) => ({
  gameweek, points, benchPoints: 0, totalPoints: 0, rank: 0, overallRank: 0, transfers: 0, hit: 0, teamValue: 100,
});

test("the last 7 finished weeks, oldest first, skipping weeks without points", () => {
  const history = { gameweeks: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((g) => gw(g, g * 10)).concat([gw(10, null)]), seasons: [] };
  assert.deepEqual(recentPoints(history).map((r) => r.gameweek), [3, 4, 5, 6, 7, 8, 9]);
});

test("a recap of an older week shows the run that led to it", () => {
  const history = { gameweeks: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((g) => gw(g, g)), seasons: [] };
  assert.deepEqual(recentPoints(history, 3, 5).map((r) => r.gameweek), [3, 4, 5]);
});

test("no history, no line", () => {
  assert.deepEqual(recentPoints(null), []);
  assert.deepEqual(recentPoints({ gameweeks: [], seasons: [] }), []);
});
