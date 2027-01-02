import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { EoGroup } from "../../src/lib/eoTypes.ts";
import { leagueEoKey, readLeagueEo, writeLeagueEo } from "../../src/lib/leagueEoCache.ts";

const g = globalThis as unknown as { localStorage?: unknown };
let data: Map<string, string>;
beforeEach(() => {
  data = new Map();
  g.localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() { return data.size; },
  };
});

const group = (gameweek: number, label = "Mates"): EoGroup => ({ id: "league", label, gameweek, n: 12, asOf: null, eo: { "1": 50 }, managers: [] });

test("a league's EO round-trips by gameweek and league", () => {
  writeLeagueEo(7, 100, group(7));
  assert.equal(readLeagueEo(7, 100)?.label, "Mates");
  assert.equal(readLeagueEo(7, 101), null); // another league
  assert.equal(readLeagueEo(8, 100), null); // another gameweek
});

test("writing a new gameweek clears the older ones but keeps the same gameweek's other leagues", () => {
  writeLeagueEo(7, 100, group(7));
  writeLeagueEo(7, 200, group(7, "Work"));
  data.set("other:key", "x");
  writeLeagueEo(8, 100, group(8));
  assert.deepEqual([...data.keys()].sort(), [leagueEoKey(8, 100), "other:key"].sort());
  writeLeagueEo(8, 200, group(8, "Work"));
  assert.equal(readLeagueEo(8, 100)?.gameweek, 8);
});

test("malformed or mismatched stored values read as missing", () => {
  data.set(leagueEoKey(7, 1), "{bad");
  assert.equal(readLeagueEo(7, 1), null);
  data.set(leagueEoKey(7, 2), JSON.stringify({ ...group(6) })); // stored under 7 but says 6
  assert.equal(readLeagueEo(7, 2), null);
  data.set(leagueEoKey(7, 3), JSON.stringify({ id: "top1k", label: "x", gameweek: 7, eo: {} }));
  assert.equal(readLeagueEo(7, 3), null);
  data.set(leagueEoKey(7, 4), JSON.stringify({ ...group(7), managers: undefined })); // from a build that kept no managers
  assert.equal(readLeagueEo(7, 4), null);
});

test("no storage at all is fine", () => {
  g.localStorage = undefined;
  assert.equal(readLeagueEo(7, 1), null);
  assert.doesNotThrow(() => writeLeagueEo(7, 1, group(7)));
});
