import { test } from "node:test";
import assert from "node:assert/strict";
import { compact, priceSignal } from "@/lib/priceWatch";

const w = (percent: number, o: Record<string, number | null> = {}) => ({
  percent, likelihood: 0, hourlyRate: 0, changeThisGw: 0, netTransfers: null, ...o,
});

test("priceSignal flags near +/-100 or a +/-4 bucket only", () => {
  assert.equal(priceSignal(w(95.7)), "rise");
  assert.equal(priceSignal(w(-90)), "fall");
  assert.equal(priceSignal(w(40, { likelihood: 4 })), "rise");
  assert.equal(priceSignal(w(-40, { likelihood: -5 })), "fall");
  assert.equal(priceSignal(w(82.6, { likelihood: 3 })), null);
  assert.equal(priceSignal(null), null);
  assert.equal(priceSignal(undefined), null);
  assert.equal(priceSignal(w(NaN)), null);
});

test("compact rounds to sensible units", () => {
  assert.equal(compact(950), "+950");
  assert.equal(compact(9960), "+10k");
  assert.equal(compact(-4602), "-5k");
  assert.equal(compact(999_999), "+1.0m");
  assert.equal(compact(1_240_000), "+1.2m");
});
