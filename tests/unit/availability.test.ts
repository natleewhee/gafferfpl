import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasRiskData, risksForGameweek, banRiskLabel, BRINK_BOOKING_RATE } from "@/lib/availability";

const base = { status: "a" as const, chance: null, news: null };
const ban = { kind: "suspension_risk", gameweek: null, notes: "4 yellow cards." };
const loan16 = { kind: "loan_ineligible", gameweek: 16, notes: "Loan GW16." };
const loan27 = { kind: "loan_ineligible", gameweek: 27, notes: "Loan GW27." };

test("risksForGameweek keeps undated and same-gameweek risks only", () => {
  const a = { ...base, risks: [ban, loan16, loan27] };
  assert.deepEqual(risksForGameweek(a, 16), [ban, loan16]);
  assert.deepEqual(risksForGameweek(a, 10), [ban]);
});

test("risksForGameweek tolerates old forecasts with no risks field", () => {
  assert.deepEqual(risksForGameweek(base, 10), []);
  assert.deepEqual(risksForGameweek(null, 10), []);
});

test("hasRiskData tells a missing field from an empty list", () => {
  assert.equal(hasRiskData([{ availability: { status: "a", chance: null, news: null } }]), false);
  assert.equal(hasRiskData([{ availability: { status: "a", chance: null, news: null, risks: [] } }]), true);
});

test("risksForGameweek ignores kinds the row is not labelled for", () => {
  const odd = { kind: "something_new", gameweek: null, notes: "x" };
  assert.deepEqual(risksForGameweek({ status: "a", chance: null, news: null, risks: [odd] }, 10), []);
});

test("ban-risk label: each player's chance of the booking, by position", () => {
  assert.equal(banRiskLabel({ webName: "Groß", position: "MID" }), "Groß 19%");
  assert.equal(banRiskLabel({ webName: "De Cuyper", position: "DEF" }), "De Cuyper 14%");
  assert.equal(banRiskLabel({ webName: "X", position: null }), "X");
});

test("ban-risk rates match the forecast's own (engine/config.py)", () => {
  const src = readFileSync(join(process.cwd(), "engine", "config.py"), "utf8");
  const m = /BRINK_BOOKING_RATE = \{([^}]*)\}/.exec(src)!;
  const py = Object.fromEntries([...m[1].matchAll(/(\d):\s*([\d.]+)/g)].map((x) => [Number(x[1]), Number(x[2])]));
  assert.deepEqual(
    { GKP: py[1], DEF: py[2], MID: py[3], FWD: py[4] },
    BRINK_BOOKING_RATE,
  );
});
