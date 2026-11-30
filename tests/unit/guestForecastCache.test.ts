import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CACHE_NAME,
  clearCachedForecast,
  readCachedForecast,
  rememberTeam,
  saveCachedForecast,
  savedForecastNote,
  type CacheStorageLike,
} from "@/lib/guestForecastCache";
import type { Forecast } from "@/lib/snapshots";

function fakeStore() {
  const files = new Map<string, string>();
  const store: CacheStorageLike = {
    async open(name) {
      assert.equal(name, CACHE_NAME);
      return {
        async match(url) {
          const body = files.get(url);
          return body === undefined ? undefined : new Response(body);
        },
        async put(url, res) {
          files.set(url, await res.text());
        },
        async delete(url) {
          return files.delete(url);
        },
      };
    },
  };
  return { store, files };
}

const forecast = (generatedAt = "2026-11-28T13:10:00Z") =>
  ({ generatedAt, targetGameweek: 14, basedOnGameweek: 13, squad: { players: [], bank: 0 } }) as unknown as Forecast;

test("rememberTeam keeps the latest two, most recent first", () => {
  assert.deepEqual(rememberTeam([], "1"), { index: ["1"], evicted: [] });
  assert.deepEqual(rememberTeam(["1"], "2"), { index: ["2", "1"], evicted: [] });
  assert.deepEqual(rememberTeam(["2", "1"], "3"), { index: ["3", "2"], evicted: ["1"] });
  assert.deepEqual(rememberTeam(["3", "2"], "2"), { index: ["2", "3"], evicted: [] });
});

test("a saved forecast reads back with its saved time", async () => {
  const { store } = fakeStore();
  await saveCachedForecast("123", forecast(), new Date("2026-11-28T13:10:00Z"), store);
  const got = await readCachedForecast("123", store);
  assert.equal(got?.savedAt, "2026-11-28T13:10:00.000Z");
  assert.equal(got?.forecast.targetGameweek, 14);
  assert.equal(await readCachedForecast("999", store), null);
});

test("saving a third team drops the oldest", async () => {
  const { store, files } = fakeStore();
  for (const id of ["1", "2", "3"]) await saveCachedForecast(id, forecast(), new Date(), store);
  assert.equal(await readCachedForecast("1", store), null);
  assert.ok(await readCachedForecast("2", store));
  assert.ok(await readCachedForecast("3", store));
  assert.equal([...files.keys()].filter((k) => !k.endsWith("index")).length, 2);
});

test("clearing forgets one team and leaves the other", async () => {
  const { store } = fakeStore();
  await saveCachedForecast("1", forecast(), new Date(), store);
  await saveCachedForecast("2", forecast(), new Date(), store);
  await clearCachedForecast("1", store);
  assert.equal(await readCachedForecast("1", store), null);
  assert.ok(await readCachedForecast("2", store));
});

test("a record of the wrong shape or version reads as empty", async () => {
  const { store, files } = fakeStore();
  files.set("/__guest-forecast/5", JSON.stringify({ v: 0, savedAt: "x", forecast: forecast() }));
  files.set("/__guest-forecast/6", JSON.stringify({ v: 1, savedAt: "2026-11-28T00:00:00Z", forecast: { nope: 1 } }));
  files.set("/__guest-forecast/7", "not json");
  for (const id of ["5", "6", "7"]) assert.equal(await readCachedForecast(id, store), null);
});

test("a missing or throwing Cache Storage is silent", async () => {
  assert.equal(await readCachedForecast("1", null), null);
  await saveCachedForecast("1", forecast(), new Date(), null);
  await clearCachedForecast("1", null);
  const boom: CacheStorageLike = {
    open: () => Promise.reject(new DOMException("denied", "SecurityError")),
  };
  assert.equal(await readCachedForecast("1", boom), null);
  await saveCachedForecast("1", forecast(), new Date(), boom);
  await clearCachedForecast("1", boom);
});

test("the note names the saved time in SGT", () => {
  const now = Date.parse("2026-11-28T14:00:00Z");
  const note = savedForecastNote({ savedAt: "2026-11-28T13:10:00Z", targetGameweek: 14, deadlineTime: "2026-12-02T17:30:00Z" }, now);
  assert.equal(note, "Showing your forecast from Sat 21:10. FPL isn't answering right now.");
});

test("the note says when the deadline has passed, and when offline", () => {
  const now = Date.parse("2026-12-03T00:00:00Z");
  const note = savedForecastNote({ savedAt: "2026-11-28T13:10:00Z", targetGameweek: 14, deadlineTime: "2026-12-02T17:30:00Z" }, now, true);
  assert.match(note, /You seem to be offline\./);
  assert.match(note, /GW14's deadline has passed, so this squad may be out of date\.$/);
  assert.doesNotMatch(savedForecastNote({ savedAt: "2026-11-28T13:10:00Z", targetGameweek: 14 }, now), /deadline/);
});
