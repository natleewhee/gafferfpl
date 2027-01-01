import test from "node:test";
import assert from "node:assert/strict";
import { bestRun, SHELF_SPACES, trophies } from "@/lib/trophies";
import type { CaptainWeek, HistoryGameweek } from "@/lib/snapshots";

const gw = (gameweek: number, points: number, o: Partial<HistoryGameweek> = {}): HistoryGameweek => ({
  gameweek, points, benchPoints: 4, totalPoints: 0, rank: 1_000_000, overallRank: 500_000, transfers: 0, hit: 0, teamValue: 100, average: 50, ...o,
});
const cap = (gameweek: number, captainPoints: number, multiplier = 2): CaptainWeek => ({
  gameweek, captainPoints, multiplier, captainId: 1, captain: "Haaland", bestId: 1, best: "Haaland", bestPoints: captainPoints,
} as CaptainWeek);
const weeks = [gw(1, 60), gw(2, 70, { benchPoints: 19, overallRank: 300_000 }), gw(3, 40), gw(4, 91, { rank: 12_345, overallRank: 250_000 })];
const seasons = [{ season: "2024/25", totalPoints: 2260, rank: 2_014_262 }, { season: "2025/26", totalPoints: 2287, rank: 241_694 }];
const by = (kind: string, list: ReturnType<typeof trophies>) => list.find((t) => t.kind === kind);

test("each trophy is the best of its kind, with its week", () => {
  const t = trophies({ gameweeks: weeks, seasons }, [cap(1, 15), cap(2, 12, 3), cap(4, 2)]);
  assert.equal(t.length, SHELF_SPACES);
  assert.deepEqual([by("cup", t)?.value, by("cup", t)?.when], ["91 pts", "GW4"]);
  assert.match(by("cup", t)!.story, /^41 more/);
  // a tripled 12 beats a doubled 15
  assert.deepEqual([by("armband", t)?.value, by("armband", t)?.when], ["36 pts", "GW2"]);
  assert.match(by("armband", t)!.story, /tripled/);
  assert.deepEqual([by("bench", t)?.value, by("bench", t)?.when], ["19 pts", "GW2"]);
  assert.equal(by("medal", t)?.value, "12,345");
  assert.deepEqual([by("flame", t)?.value, by("flame", t)?.when], ["2 weeks", "GW1–2"]);
  assert.deepEqual([by("shield", t)?.value, by("shield", t)?.when], ["241,694", "2025/26"]);
});

test("a guest has no captain record, so the biggest climb takes its place", () => {
  const t = trophies({ gameweeks: weeks, seasons }, null);
  assert.equal(by("armband", t), undefined);
  assert.deepEqual([by("rocket", t)?.value, by("rocket", t)?.when], ["+250,000", "GW4"]);
});

test("a new team wins only what it has earned", () => {
  assert.deepEqual(trophies({ gameweeks: [], seasons: [] }), []);
  const t = trophies({ gameweeks: [gw(1, 30, { benchPoints: 0, rank: null })], seasons: [] });
  assert.deepEqual(t.map((x) => x.kind), ["cup"]);
  assert.doesNotMatch(t[0].story, /more than/);
});

test("a missed week breaks a streak", () => {
  const played = [gw(1, 60), gw(2, 60), gw(4, 60)] as Parameters<typeof bestRun>[0];
  assert.deepEqual(bestRun(played), { from: 1, to: 2, weeks: 2 });
});
