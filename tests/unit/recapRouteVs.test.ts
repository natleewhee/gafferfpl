import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

/* /api/recap carries `vsField` for a finished gameweek when data/eo/top1k-gw{N}.json exists, and leaves it
 * out (the recap still loads) when it does not or is unusable. Runs in a temp working directory. */

const tmp = mkdtempSync(join(tmpdir(), "recap-vs-"));
mkdirSync(join(tmp, "data", "eo"), { recursive: true });
process.chdir(tmp);
const eoFile = join(tmp, "data", "eo", "top1k-gw14.json");

const realFetch = globalThis.fetch;
beforeEach(() => {
  rmSync(eoFile, { force: true });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/bootstrap-static/")) {
      return Response.json({
        events: [{ id: 14, finished: true, data_checked: true, average_entry_score: 48 }],
        elements: [
          { id: 1, web_name: "Jackson", selected_by_percent: "5", team: 1 },
          { id: 2, web_name: "Verbruggen", selected_by_percent: "3", team: 1 },
          { id: 9, web_name: "Haaland", selected_by_percent: "60", team: 1 },
        ],
        teams: [{ id: 1, short_name: "AAA" }],
      });
    }
    if (url.includes("/event/14/live/")) {
      return Response.json({ elements: [
        { id: 1, stats: { total_points: 1, minutes: 90 } },
        { id: 2, stats: { total_points: 9, minutes: 90 } },
        { id: 9, stats: { total_points: 13, minutes: 90 } },
      ] });
    }
    if (url.includes("/picks/")) {
      return Response.json({ picks: [
        { element: 1, position: 1, multiplier: 2, is_captain: true, is_vice_captain: false },
        { element: 2, position: 2, multiplier: 1, is_captain: false, is_vice_captain: true },
      ], active_chip: null, automatic_subs: [] });
    }
    if (url.includes("/history/")) return Response.json({ current: [{ event: 14, points: 11, overall_rank: 242000, event_transfers_cost: 0, points_on_bench: 0 }] });
    if (url.includes("/transfers/")) return Response.json([]);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const get = async () => {
  const { GET } = await import("../../src/app/api/recap/route.ts");
  const res = await GET(new NextRequest("http://localhost/api/recap?teamId=1168513"));
  assert.equal(res.status, 200);
  return res.json();
};

test("a snapshot for the week adds vsField, worked out from the week's picks and points", async () => {
  writeFileSync(eoFile, JSON.stringify({ gw: 14, asOf: "2026-12-07T23:48:17Z", n: 1000, eo: { "9": 140, "2": 10 }, captainPct: { "9": 40 }, avgHit: 0 }));
  const json = await get();
  assert.equal(json.recap.gameweek, 14);
  const v = json.vsField;
  assert.equal(v.label, "Top 1k");
  assert.equal(v.me, 11); // Jackson 1×2 + Verbruggen 9
  assert.equal(v.average, 19.1); // Haaland 13×1.4 + Verbruggen 9×0.1
  assert.deepEqual(v.lost[0], { name: "Haaland", points: 13, effect: -18.2 });
  assert.deepEqual(v.gained.map((l: { name: string }) => l.name), ["Verbruggen", "Jackson"]);
  assert.deepEqual(v.captain, { mine: "Jackson", theirs: "Haaland", theirsPct: 40, minePct: 0 });
});

test("no snapshot, or a broken one: the recap still loads, without vsField", async () => {
  let json = await get();
  assert.equal(json.recap.gameweek, 14);
  assert.equal(json.vsField, undefined);
  writeFileSync(eoFile, "{ not json");
  json = await get();
  assert.equal(json.recap.gameweek, 14);
  assert.equal(json.vsField, undefined);
});
