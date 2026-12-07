import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

/* /api/live carries `eoGroups` for "vs the field": top1k from data/eo/top1k-gw{gw}.json when it exists,
 * overall from bootstrap selected_by_percent (a proxy). Each is absent, never an error, when its data is.
 * The data directory is the working directory's, so this file runs in a temp copy with gw10's forecast. */

const real = join(process.cwd(), "data", "forecast");
const tmp = mkdtempSync(join(tmpdir(), "live-eo-"));
mkdirSync(join(tmp, "data", "forecast"), { recursive: true });
mkdirSync(join(tmp, "data", "eo"), { recursive: true });
copyFileSync(join(real, "gw10.json"), join(tmp, "data", "forecast", "gw10.json"));
process.chdir(tmp);

const eoFile = join(tmp, "data", "eo", "top1k-gw10.json");
const top1k = { gw: 10, asOf: "2026-10-30T11:00:00Z", n: 998, eo: { "11": 142.5, "12": 8.1 }, captainPct: { "11": 60.2 }, avgHit: 0.6 };

let selected: (string | undefined)[] = ["35.1", "0.04", "0.1", undefined];
const realFetch = globalThis.fetch;
beforeEach(() => {
  writeFileSync(eoFile, JSON.stringify(top1k));
  selected = ["35.1", "0.04", "0.1", undefined];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/bootstrap-static/")) {
      return Response.json({
        events: [{ id: 10, is_current: true, finished: false, deadline_time: "2026-10-30T10:00:00Z" }],
        elements: [11, 12, 13, 14, 15].map((id, i) => ({
          id, team: 1, element_type: i === 0 ? 1 : 3, web_name: `P${id}`, code: id, selected_by_percent: selected[i],
        })),
        teams: [{ id: 1, short_name: "AAA" }],
      });
    }
    if (url.includes("/live/")) return Response.json({ elements: [{ id: 11, stats: { total_points: 2, minutes: 45 } }] });
    if (url.includes("/fixtures/")) return Response.json([]);
    if (url.includes("/picks/")) {
      return Response.json({
        picks: [{ element: 11, position: 1, multiplier: 1, is_captain: true, is_vice_captain: false }],
        entry_history: { event_transfers_cost: 0 },
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const get = async () => {
  const { GET } = await import("../../src/app/api/live/route.ts");
  const res = await GET(new NextRequest("http://localhost/api/live"));
  assert.equal(res.status, 200);
  return res.json();
};

test("top1k comes from the snapshot file and overall from selected_by_percent, flagged as a proxy", async () => {
  const json = await get();
  assert.deepEqual(json.eoGroups.top1k, {
    id: "top1k", label: "Top 1k", gameweek: 10, n: 998, asOf: top1k.asOf,
    eo: top1k.eo, captainPct: top1k.captainPct, avgHit: 0.6,
  });
  // only players at 0.1% or more; a missing value is left out
  assert.deepEqual(json.eoGroups.overall, {
    id: "overall", label: "Overall", gameweek: 10, n: 0, asOf: null, eo: { "11": 35.1, "13": 0.1 }, proxy: true,
  });
});

test("no snapshot file: top1k is absent, overall stays", async () => {
  rmSync(eoFile);
  const json = await get();
  assert.equal(json.eoGroups.top1k, undefined);
  assert.equal(json.eoGroups.overall.proxy, true);
});

test("an unparseable snapshot file is absent, not an error", async () => {
  writeFileSync(eoFile, "{oops");
  const json = await get();
  assert.equal(json.eoGroups.top1k, undefined);
  assert.ok(json.eoGroups.overall);
});

test("no data for either group: no eoGroups field at all", async () => {
  rmSync(eoFile);
  selected = [undefined, "0", "0.05", "", "abc"];
  const json = await get();
  assert.equal("eoGroups" in json, false);
  assert.equal(json.gameweek, 10); // the rest of the payload is untouched
});

test("namesFor names every player with EO of at least 1% in any group, and no one else", async () => {
  const { namesFor } = await import("@/lib/eoGroups");
  const bootstrap = { elements: [
    { id: 1, web_name: "Salah" }, { id: 2, web_name: "Palmer" }, { id: 3, web_name: "Obscure" }, { id: 4, web_name: "Mid" },
  ] };
  const names = namesFor(bootstrap, [
    { id: "top1k", label: "Top 1k", gameweek: 14, n: 1000, asOf: null, eo: { "1": 180.2, "3": 0.4 } },
    { id: "overall", label: "Overall", gameweek: 14, n: 0, asOf: null, eo: { "2": 35, "4": 1 }, proxy: true },
    undefined,
  ]);
  assert.deepEqual(names, { "1": "Salah", "2": "Palmer", "4": "Mid" });
});
