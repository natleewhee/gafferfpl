import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildTracker, pickThreats, type FplBootstrap, type FplFixture, type LivePayload, type LiveThreat } from "../../src/lib/liveBlend.ts";
import { buildRankThreats } from "../../src/lib/rankThreats.ts";
import { rankThreatPool, THREAT_SHOWN } from "../../src/lib/threatRank.ts";

const here = dirname(fileURLToPath(import.meta.url));
const load = (): LivePayload => JSON.parse(readFileSync(join(here, "..", "e2e", "fixtures", "live-a.json"), "utf8"));

const t = (id: number, ownedPct: number): LiveThreat => ({
  id, webName: `P${id}`, team: "AAA", ownedPct, opponent: "BBB (H)", kickoffTime: "2026-10-11T15:30:00Z",
});
const pool = [t(1, 60), t(2, 50), t(3, 40), t(4, 30), t(5, 20), t(6, 12), t(7, 8)];
const top1k = { label: "Top 1k", proxy: false, eo: { "7": 120, "3": 90, "2": 70, "1": 20 } as Record<string, number> };

test("no group: plain ownership order, ownership floor kept, at most five", () => {
  const out = rankThreatPool(pool, null);
  assert.deepEqual(out.map((x) => x.id), [1, 2, 3, 4, 5]);
  assert.ok(out.every((x) => x.shownLabel === null && x.shownPct === x.ownedPct));
  assert.equal(THREAT_SHOWN, 5);
  assert.deepEqual(rankThreatPool([t(7, 8)], null), []); // below the 10% floor
});

test("a group re-ranks by its EO, and a player it does not list falls back to his ownership", () => {
  const out = rankThreatPool(pool, top1k);
  // EO: P7 120, P3 90, P2 70, then fallbacks by ownership: P1 20 (listed) ties P5 20 (fallback) -> higher ownership first
  assert.deepEqual(out.slice(0, 3).map((x) => x.id), [7, 3, 2]);
  assert.equal(out.length, THREAT_SHOWN);
  const p7 = out[0];
  assert.equal(p7.shownPct, 120);
  assert.equal(p7.shownLabel, "Top 1k");
  const p4 = out.find((x) => x.id === 4)!;
  assert.equal(p4.shownPct, 30); // not in the group: ownership
  assert.equal(p4.shownLabel, null);
});

test("the pool is sliced to five whatever its size", () => {
  const big = Array.from({ length: 15 }, (_, i) => t(i + 1, 50 - i));
  assert.equal(rankThreatPool(big, null).length, 5);
  assert.equal(rankThreatPool(big, { label: "L", eo: {} }).length, 5);
});

test("the rank-threats card follows the group and quotes its label", () => {
  const p: LivePayload = { ...load(), threats: [t(901, 60), t(902, 40), t(903, 12)] };
  const lines = (g: { label: string; proxy?: boolean; eo: Record<string, number> } | null) => buildRankThreats(p, null, buildTracker(p, null), g).filter((l) => l.kind === "missing");
  assert.deepEqual(lines(null).map((l) => l.key), ["miss-901", "miss-902", "miss-903"]);
  assert.match(lines(null)[0].text, /^60% of managers own P901,/);
  const g = { label: "Top 1k", proxy: false, eo: { "903": 95, "901": 40 } };
  const proxy = { label: "Overall", proxy: true, eo: { "902": 33 } };
  const out = lines(g);
  assert.deepEqual(out.map((l) => l.key), ["miss-903", "miss-901", "miss-902"]);
  assert.match(out[0].text, /^95% of Top 1k count P903,/);
  assert.match(out[2].text, /^40% of managers own P902,/); // not in the group: ownership
  assert.match(lines(proxy).find((l) => l.key === "miss-902")!.text, /^33% of Overall own P902,/); // a proxy group is ownership, not EO
});

const bs = (n: number, topOwned: number, eoOnly: number[] = []): FplBootstrap => ({
  events: [],
  teams: [{ id: 1, short_name: "AAA" }, { id: 2, short_name: "BBB" }],
  elements: Array.from({ length: n }, (_, i) => ({
    id: i + 10, team: 1, element_type: 3, web_name: `E${i + 10}`,
    selected_by_percent: String(eoOnly.includes(i + 10) ? 6 : topOwned - i * 0.5),
  })),
});
const fixtures = (): Map<number, FplFixture[]> => {
  const f: FplFixture = { event: 9, team_h: 1, team_a: 2, kickoff_time: "2026-10-11T15:30:00Z" };
  return new Map([[1, [f]], [2, [f]]]);
};
const run = (b: FplBootstrap, top1kEo?: Record<string, number>) =>
  pickThreats({ bootstrap: b, picks: { picks: [] }, fixturesByTeam: fixtures(), teamName: new Map([[1, "AAA"], [2, "BBB"]]), components: {}, top1kEo });

test("pickThreats sends up to 15, most owned first; without an EO map it is the 15 most owned", () => {
  const out = run(bs(30, 40));
  assert.equal(out.length, 15);
  assert.deepEqual(out.slice(0, 5).map((x) => x.id), [10, 11, 12, 13, 14]);
  assert.ok(out.every((x, i) => i === 0 || out[i - 1].ownedPct >= x.ownedPct));
});

test("pickThreats adds high top-1k EO players beyond the most owned, within 15", () => {
  const b = bs(30, 40, [38, 39]); // two players owned by only 6% overall
  const out = run(b, { "38": 140, "39": 120, "12": 200, "20": 5 });
  assert.equal(out.length, 15);
  const ids = out.map((x) => x.id);
  assert.ok(ids.includes(38) && ids.includes(39), "EO-led players join the pool");
  assert.deepEqual(ids.slice(0, 10), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]); // top 10 by ownership always stay
  assert.ok(out.find((x) => x.id === 38)!.ownedPct < 10);
  // the plain-ownership top five is unchanged
  assert.deepEqual(rankThreatPool(out, null).map((x) => x.id), [10, 11, 12, 13, 14]);
});

test("pickThreats ignores EO below 10% and tops up with ownership when few players have high EO", () => {
  const out = run(bs(30, 40), { "29": 4 });
  assert.equal(out.length, 15);
  assert.ok(!out.some((x) => x.id === 39));
});
