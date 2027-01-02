import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

/* /api/league/eo with FPL stubbed: call counts (cold, warm), the membership rule, partial failure, EO maths. */

const ME = 500;
const realFetch = globalThis.fetch;
let urls: string[] = [];
let failPicks = new Set<number>();
let myLeagues: { id: number; name: string; league_type: string }[] = [];
let inFlight = 0;
let maxInFlight = 0;

/** 120 managers: entry e has start-of-GW rank e (rank is reversed, so the right field is used), me included at 3. */
const entries = Array.from({ length: 120 }, (_, i) => (i === 2 ? ME : i + 1));
const row = (entry: number, i: number) => ({ entry, rank: 1000 - i, last_rank: i + 1, player_name: `Manager ${entry}`, entry_name: `XI ${entry}` });

beforeEach(async () => {
  urls = [];
  failPicks = new Set();
  inFlight = 0;
  maxInFlight = 0;
  myLeagues = [{ id: 77, name: "The Lads", league_type: "x" }, { id: 314, name: "Overall", league_type: "s" }];
  (await import("../../src/lib/leagueEo.ts")).clearLeagueEoCache();
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.includes("/bootstrap-static/")) return Response.json({ events: [{ id: 10, is_current: true }], elements: [], teams: [] });
    if (/\/entry\/\d+\/$/.test(url)) return Response.json({ leagues: { classic: myLeagues } });
    if (url.includes("/leagues-classic/77/standings/")) {
      const page = Number(url.split("page_standings=")[1]);
      const slice = entries.map(row).slice((page - 1) * 50, page * 50);
      return Response.json({ league: { id: 77, name: "The Lads" }, standings: { results: slice, has_next: page === 1 } });
    }
    const m = url.match(/\/entry\/(\d+)\/event\/10\/picks\//);
    if (m) {
      const id = Number(m[1]);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight -= 1;
      if (failPicks.has(id)) return new Response("no", { status: 500 });
      // everyone owns 1 (captain, x2 or x3 on a triple captain for even ids) and benches 9
      return Response.json({
        picks: [
          { element: 1, multiplier: id % 2 ? 2 : 3, is_captain: true },
          { element: 2, multiplier: 1, is_captain: false },
          { element: 9, multiplier: 0, is_captain: false },
        ],
        entry_history: { event_transfers_cost: id % 5 === 0 ? 4 : 0 },
      });
    }
    return new Response("nf", { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const call = async (qs = "leagueId=77&teamId=500") => {
  const { GET } = await import("../../src/app/api/league/eo/route.ts");
  const res = await GET(new NextRequest(`http://localhost/api/league/eo?${qs}`));
  return { status: res.status, body: await res.json() };
};
const picksCalls = () => urls.filter((u) => u.includes("/picks/"));

test("cold: at most 52 calls beyond entry and bootstrap, then 0 warm", async () => {
  const cold = await call();
  assert.equal(cold.status, 200);
  assert.equal(urls.filter((u) => !u.includes("/entry/500/") && !u.includes("/bootstrap-static/")).length, 52); // 2 standings + 50 picks
  assert.ok(maxInFlight <= 8 && maxInFlight > 1, `in flight ${maxInFlight}`);
  urls = [];
  const warm = await call();
  assert.deepEqual(warm.body, cold.body);
  assert.equal(urls.filter((u) => u.includes("/picks/") || u.includes("/standings/")).length, 0);
});

test("the group is the 50 best by start-of-GW rank, without the manager", async () => {
  const { body } = await call();
  const ids = picksCalls().map((u) => Number(u.match(/entry\/(\d+)\//)![1]));
  assert.equal(ids.length, 50);
  assert.ok(!ids.includes(ME));
  assert.deepEqual([...ids].sort((a, b) => a - b), [1, 2, ...Array.from({ length: 48 }, (_, i) => i + 4)]); // ranks 1-51 minus rank 3 (me)
  assert.equal(body.group.n, 50);
});

test("EO, captain share, average hit and the group's identity", async () => {
  const { body } = await call();
  const g = body.group;
  assert.equal(body.leagueId, 77);
  assert.deepEqual([g.id, g.label, g.gameweek, g.n], ["league", "The Lads", 10, 50]);
  assert.ok(typeof g.asOf === "string" && !Number.isNaN(Date.parse(g.asOf)));
  // ids 1,2,4..49: odd ids captain x2, even ids x3 -- the sum divides by 50
  const ids = [1, 2, ...Array.from({ length: 48 }, (_, i) => i + 4)];
  const expected = ids.reduce((s, id) => s + (id % 2 ? 2 : 3), 0) / 50 * 100;
  assert.equal(g.eo["1"], Math.round(expected * 10) / 10);
  assert.equal(g.eo["2"], 100);
  assert.equal(g.eo["9"], undefined); // benched: not in EO
  assert.equal(g.captainPct["1"], 100);
  assert.equal(g.avgHit, Math.round((ids.filter((i) => i % 5 === 0).length * 4 / 50) * 10) / 10);
  assert.equal("proxy" in g, false);
});

test("a league the manager is not in, or not a private classic league, is a 403 not_member with no picks read", async () => {
  for (const qs of ["leagueId=88&teamId=500", "leagueId=314&teamId=500"]) {
    const { status, body } = await call(qs);
    assert.equal(status, 403);
    assert.equal(body.code, "not_member");
  }
  assert.equal(picksCalls().length, 0);
});

test("a missing or malformed leagueId is a 400", async () => {
  for (const qs of ["teamId=500", "leagueId=abc&teamId=500", "leagueId=0&teamId=500"]) assert.equal((await call(qs)).status, 400);
});

test("each manager read comes with their name and multipliers, the bench and the manager asking left out", async () => {
  failPicks = new Set([4]);
  const { managers } = (await call()).body.group;
  assert.equal(managers.length, 49);
  assert.deepEqual(managers[0], { id: 1, name: "Manager 1", mult: { "1": 2, "2": 1 } });
  assert.ok(!managers.some((m: { id: number }) => m.id === ME || m.id === 4));
});

test("failed picks lower n and never fail the route", async () => {
  failPicks = new Set([1, 2, 4, 5, 6]);
  const { status, body } = await call();
  assert.equal(status, 200);
  assert.equal(body.group.n, 45);
  assert.equal(body.group.eo["2"], 100);
});

test("every picks call failing is a 200 with n 0, and is retried on the next request", async () => {
  failPicks = new Set(entries);
  const { status, body } = await call();
  assert.equal(status, 200);
  assert.deepEqual([body.group.n, body.group.eo], [0, {}]);
  failPicks = new Set();
  assert.equal((await call()).body.group.n, 50);
});

test("page 2 of the standings failing leaves a smaller group, not an error", async () => {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes("page_standings=2")) return new Response("no", { status: 500 });
    return inner(input, init);
  }) as typeof fetch;
  const ok = await call();
  assert.equal(ok.status, 200);
  assert.equal(ok.body.group.n, 49); // page 1 alone holds 50 managers, one of them me
});

test("the cache expires after 15 minutes", async () => {
  const { buildLeagueEoGroup, LEAGUE_EO_TTL_MS } = await import("../../src/lib/leagueEo.ts");
  await buildLeagueEoGroup({ leagueId: 77, gameweek: 10, excludeEntry: ME, now: 1_000 });
  const first = urls.length;
  await buildLeagueEoGroup({ leagueId: 77, gameweek: 10, excludeEntry: ME, now: 1_000 + LEAGUE_EO_TTL_MS - 1 });
  assert.equal(urls.length, first);
  await buildLeagueEoGroup({ leagueId: 77, gameweek: 10, excludeEntry: ME, now: 1_000 + LEAGUE_EO_TTL_MS });
  assert.ok(urls.length > first);
});

test("the standings failing on page 1 is an upstream error", async () => {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes("/leagues-classic/")) return new Response("no", { status: 500 });
    return inner(input, init);
  }) as typeof fetch;
  assert.equal((await call()).status, 502);
});
