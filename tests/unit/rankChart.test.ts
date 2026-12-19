import { test } from "node:test";
import assert from "node:assert/strict";
import { compactRank, rankSummary, rankY } from "../../src/lib/rankChart.ts";

// Nat's 2026/27 season to GW14, from the History card
const season = [
  [1, 4_100_000], [2, 784_000], [3, 690_000], [4, 347_000], [5, 387_000], [6, 813_000], [7, 287_000],
  [8, 99_000], [9, 102_000], [10, 105_000], [11, 56_000], [12, 144_000], [13, 151_000], [14, 242_000],
].map(([gameweek, overallRank]) => ({ gameweek, overallRank }));

test("a fall from 56k to 242k is a visible share of the chart, not a few pixels", () => {
  const ys = (r: number) => rankY(r, 56_000, 4_100_000, 10, 100);
  assert.equal(ys(56_000), 10); // best at the top
  assert.equal(ys(4_100_000), 100); // worst at the bottom
  // linear, this was (242k - 56k) / (4.1M - 56k) * 90 = about 4 px; on the log scale it is about 30
  assert.ok(ys(242_000) - ys(56_000) > 25, `got ${ys(242_000) - ys(56_000)}`);
  // equal ratios get equal heights
  assert.ok(Math.abs((ys(224_000) - ys(56_000)) - (ys(4_000_000) - ys(1_000_000))) < 1e-9);
});

test("rankY keeps a single rank in the middle and clamps outside the range", () => {
  assert.equal(rankY(5000, 5000, 5000, 10, 100), 55);
  assert.equal(rankY(1, 56_000, 4_100_000, 10, 100), 10);
  assert.equal(rankY(9_000_000, 56_000, 4_100_000, 10, 100), 100);
});

test("the summary says where you are, your best, the last three weeks and the season", () => {
  assert.deepEqual(rankSummary(season), {
    current: 242_000,
    best: { rank: 56_000, gameweek: 11 },
    recent: { gained: -186_000, weeks: 3 }, // GW11 56k -> GW14 242k
    season: { gained: 3_858_000, from: 4_100_000 },
  });
});

test("the summary leaves out what would repeat or mislead", () => {
  // best is now: no "best" part
  assert.equal(rankSummary([{ gameweek: 1, overallRank: 900_000 }, { gameweek: 2, overallRank: 100_000 }])!.best, null);
  // fewer than four weeks: no three-week change, but the season change is there
  const two = rankSummary([{ gameweek: 1, overallRank: 900_000 }, { gameweek: 2, overallRank: 100_000 }])!;
  assert.equal(two.recent, null);
  assert.deepEqual(two.season, { gained: 800_000, from: 900_000 });
  // nulls are skipped, nothing at all gives null
  assert.equal(rankSummary([{ gameweek: 1, overallRank: null }]), null);
  assert.equal(rankSummary([{ gameweek: 1, overallRank: 5 }])!.season, null);
});

test("compactRank", () => {
  assert.equal(compactRank(242_000), "242k");
  assert.equal(compactRank(999_499), "999k");
  assert.equal(compactRank(999_700), "1.0M", "never \"1000k\"");
  assert.equal(compactRank(4_100_000), "4.1M");
  assert.equal(compactRank(812), "812");
  assert.equal(compactRank(null), "—");
});

test("the recent change counts gameweeks, not entries", () => {
  // GW12 has no rank: "3 GWs" back from GW14 is GW11, not GW10
  const gap = [
    { gameweek: 10, overallRank: 105_000 }, { gameweek: 11, overallRank: 56_000 }, { gameweek: 12, overallRank: null },
    { gameweek: 13, overallRank: 151_000 }, { gameweek: 14, overallRank: 242_000 },
  ];
  assert.deepEqual(rankSummary(gap)!.recent, { gained: -186_000, weeks: 3 });
  // a whole week missing from the history: the nearest week at least 3 back, and the label says how many
  const missing = [{ gameweek: 9, overallRank: 102_000 }, { gameweek: 10, overallRank: 105_000 }, { gameweek: 13, overallRank: 151_000 }, { gameweek: 14, overallRank: 242_000 }];
  assert.deepEqual(rankSummary(missing)!.recent, { gained: -137_000, weeks: 4 });
});
