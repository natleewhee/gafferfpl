import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { returnChance } from "@/lib/returnChance";

test("goals and assists points convert to expected goals and assists by position", () => {
  const fwd = returnChance(4, { goals: 4, assists: 0.3 })!; // 1 goal, 0.1 assist
  assert.ok(Math.abs(fwd.xg - 1) < 1e-9);
  assert.ok(Math.abs(fwd.xa - 0.1) < 1e-9);
  assert.ok(Math.abs(fwd.atLeastOne - (1 - Math.exp(-1.1))) < 1e-9);
  assert.ok(Math.abs(fwd.twoPlus - (1 - Math.exp(-1.1) * 2.1)) < 1e-9);
  assert.ok(Math.abs(returnChance(3, { goals: 5, assists: 0 })!.xg - 1) < 1e-9, "a midfielder's goal is 5");
  assert.ok(Math.abs(returnChance(2, { goals: 6, assists: 0 })!.xg - 1) < 1e-9, "a defender's goal is 6");
});

test("nothing expected → 0%; missing data → null; negatives never count", () => {
  assert.equal(returnChance(4, { goals: 0, assists: 0 })!.atLeastOne, 0);
  assert.equal(returnChance(4, { goals: -1, assists: 0 })!.atLeastOne, 0);
  assert.equal(returnChance(4, null), null);
  assert.equal(returnChance(undefined, { goals: 1 }), null);
  assert.equal(returnChance(9, { goals: 1 }), null);
});

test("the shipped forecast: every chance is a probability, and two-or-more never exceeds one-or-more", () => {
  const dir = join(process.cwd(), "data", "forecast");
  const f = readdirSync(dir).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(dir, f), "utf8"));
  let n = 0;
  for (const p of fc.pool) {
    const r = returnChance(p.elementType, p.components);
    if (!r) continue;
    n++;
    assert.ok(r.atLeastOne >= 0 && r.atLeastOne < 1 && r.twoPlus >= 0 && r.twoPlus <= r.atLeastOne, p.webName);
  }
  assert.ok(n > 100);
});
