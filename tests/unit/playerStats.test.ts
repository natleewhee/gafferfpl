import { test } from "node:test";
import assert from "node:assert/strict";
import {
  captainSummary,
  marketRows,
  minutesLine,
  recentRows,
  recentSummary,
  seasonSummary,
  teamRuns,
  versusExpected,
} from "@/lib/playerStats";
import type { HistoryGameweek, OpponentLeg } from "@/lib/snapshots";

test("recentRows lines the lists up on the latest week", () => {
  const rows = recentRows([8, 9, 10, 11], {
    recentPoints: [6, null, 2],
    recentMinutes: [90, 0, 70],
    recentExpected: [5.2, 4.1, null],
  });
  assert.deepEqual(rows, [
    { gameweek: 9, points: 6, minutes: 90, expected: 5.2 },
    { gameweek: 10, points: null, minutes: 0, expected: 4.1 },
    { gameweek: 11, points: 2, minutes: 70, expected: null },
  ]);
});

test("recentRows copes with a forecast that has points only", () => {
  const rows = recentRows(undefined, { recentPoints: [3, 8] });
  assert.deepEqual(rows.map((r) => [r.gameweek, r.points, r.minutes, r.expected]), [[null, 3, null, null], [null, 8, null, null]]);
  const s = recentSummary(rows);
  assert.equal(s.played, 2); // points without minutes still mean he played
  assert.equal(versusExpected(s), null);
  assert.equal(minutesLine(s, rows), null);
});

test("recentSummary compares points with xP only where a prediction exists", () => {
  const rows = recentRows([1, 2, 3, 4, 5], {
    recentPoints: [10, 2, null, 8, 1],
    recentMinutes: [90, 65, 0, 90, 20],
    recentExpected: [5, 4, 3, null, 2],
  });
  const s = recentSummary(rows);
  assert.deepEqual(s, { weeks: 5, played: 4, starts60: 3, compared: 4, points: 13, expected: 14 });
  assert.equal(versusExpected(s), "13 pts in the 4 of the last 5 GWs, 1.0 fewer than the model expected (14.0).");
  assert.equal(minutesLine(s, rows), "60+ minutes in 3 of the last 5; played in 4.");
});

test("versusExpected calls a small gap level, and minutesLine an ever-present", () => {
  const rows = recentRows([1, 2], { recentPoints: [5, 5], recentMinutes: [90, 90], recentExpected: [4.7, 4.8] });
  const s = recentSummary(rows);
  assert.equal(versusExpected(s), "10 pts in the last 2 GWs, about what the model expected (9.5).");
  assert.equal(minutesLine(s, rows), "60+ minutes in all of the last 2.");
});

test("marketRows reads ownership, net transfers and the price direction", () => {
  const rows = marketRows({
    selectedByPercent: 41.23,
    price: 10.1,
    priceWatch: { percent: 95, likelihood: 0, hourlyRate: 0, changeThisGw: 1, netTransfers: 120_400 },
  });
  assert.deepEqual(rows, [
    { label: "Owned by", value: "41.2% of managers" },
    { label: "Transfers this GW", value: "+120k net", tone: "up" },
    { label: "Price", value: "£10.1m · up £0.1m this GW, may rise soon", tone: "up" },
  ]);
  const steady = marketRows({ price: 5, priceWatch: { percent: 10, likelihood: 0, hourlyRate: 0, changeThisGw: 0, netTransfers: -900 } });
  assert.deepEqual(steady, [
    { label: "Transfers this GW", value: "-900 net", tone: "down" },
    { label: "Price", value: "£5.0m · steady", tone: undefined },
  ]);
  assert.deepEqual(marketRows({}), []);
});

const gw = (gameweek: number, points: number, o: Partial<HistoryGameweek> = {}): HistoryGameweek => ({
  gameweek, points, benchPoints: 0, totalPoints: null, rank: null, overallRank: null, transfers: 0, hit: 0, teamValue: 100, ...o,
});

test("seasonSummary adds up bench points, hits and the best and worst weeks", () => {
  const s = seasonSummary([
    gw(1, 60, { benchPoints: 4, transfers: 0 }),
    gw(2, 85, { benchPoints: 12, transfers: 2, hit: 4 }),
    gw(3, 41, { benchPoints: 1, transfers: 1 }),
    gw(4, null as unknown as number), // not played yet
  ]);
  assert.deepEqual(s, {
    weeks: 3, average: 62, best: { gameweek: 2, points: 85 }, worst: { gameweek: 3, points: 41 },
    benchPoints: 17, transfers: 3, hitPoints: 4, hitWeeks: 1, captain: null, vsAverage: null, vsTop1k: null,
  });
  assert.equal(seasonSummary([]), null);
});

test("captainSummary counts the armband's extra points and what the best pick would have added", () => {
  const week = (captainPoints: number, bestPoints: number, multiplier = 2) => ({
    gameweek: 1, captainId: 1, captain: "A", captainPoints, multiplier, bestId: 2, best: "B", bestPoints,
  });
  assert.deepEqual(captainSummary([week(12, 12), week(2, 10), week(6, 9, 3)]), {
    weeks: 3,
    extraPoints: 12 + 2 + 12, // a Triple Captain week adds twice his points
    bestPicked: 1,
    missed: 8 + 6,
  });
  assert.equal(captainSummary([]), null);
  assert.equal(captainSummary(undefined), null);
});

const leg = (team: string, fdrRating: number | null, wasHome = true): OpponentLeg => ({ team, wasHome, fdrRating });

test("teamRuns ranks every team by how easy its next fixtures are", () => {
  const teams = ["ARS", "CHE", "LIV", "MCI", "MUN", "TOT", "NEW"];
  const pool = teams.map((team, i) => ({
    team,
    // ARS 1s, CHE 2s ... NEW 7 -> capped by the scale below
    opponents: [[leg("X", Math.min(5, i + 1))], [leg("Y", Math.min(5, i + 1))]],
  }));
  pool.push({ team: "ARS", opponents: [[leg("Z", 5)], [leg("Z", 5)]] }); // a second ARS player: ignored
  pool[1].opponents = [[leg("A", 2), leg("B", 2)], []]; // CHE: a double then a blank
  const { gameweeks, rows } = teamRuns(pool, 37, 5);
  assert.deepEqual(gameweeks, [37, 38]); // the season ends at 38
  assert.deepEqual(rows.map((r) => [r.team, r.ease, r.tag]), [
    ["ARS", 10, "easy"],
    ["CHE", 8, "easy"],
    ["LIV", 6, "easy"],
    ["MCI", 4, null],
    ["MUN", 2, "tough"],
    ["NEW", 2, "tough"],
    ["TOT", 2, "tough"],
  ]);
  const che = rows.find((r) => r.team === "CHE")!;
  assert.equal(che.fixtures, 2);
  assert.deepEqual(che.cells.map((c) => c.kind), ["double", "blank"]);
  assert.equal(che.averageDifficulty, 2);
});

test("teamRuns treats an unrated fixture as middling and skips tags with too few teams", () => {
  const { rows } = teamRuns([{ team: "ARS", opponents: [[leg("X", null)]] }], 1, 5);
  assert.deepEqual(rows.map((r) => [r.ease, r.averageDifficulty, r.tag]), [[3, 3, null]]);
});

test("seasonSummary puts each week against FPL's average, where the week carries one", () => {
  const row = (gameweek: number, points: number, average?: number) => ({
    gameweek, points, average, benchPoints: 0, totalPoints: null, rank: null, overallRank: null, transfers: 0, hit: 0, teamValue: 100,
  });
  const s = seasonSummary([row(1, 60, 50), row(2, 40, 45), row(3, 55, 55), row(4, 70)])!;
  // +10, −5, 0 over the three weeks with an average; GW4 has none
  assert.deepEqual(s.vsAverage, { weeks: 3, above: 1, perGw: 1.7 });
  assert.equal(seasonSummary([row(1, 60)])!.vsAverage, null);
});

test("seasonSummary puts each week against the top 1k's average, on the weeks it was recorded", () => {
  const row = (gameweek: number, points: number, top1k?: number) => ({
    gameweek, points, top1k, benchPoints: 0, totalPoints: null, rank: null, overallRank: null, transfers: 0, hit: 0, teamValue: 100,
  });
  const s = seasonSummary([row(16, 80), row(17, 78, 65.9), row(18, 71, 73.3)])!;
  assert.deepEqual(s.vsTop1k, { weeks: 2, above: 1, perGw: 4.9 });
  assert.equal(seasonSummary([row(1, 60)])!.vsTop1k, null);
});
