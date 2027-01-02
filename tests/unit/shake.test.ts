import test from "node:test";
import assert from "node:assert/strict";
import { joltStrength, shakeDetector } from "@/lib/shake";

test("three hard jolts in under a second are a shake, once, then it rests", () => {
  const s = shakeDetector();
  assert.deepEqual([0, 200, 400].map((t) => s(25, 10_000 + t)), [false, false, true]);
  assert.deepEqual([600, 800, 1000, 1200].map((t) => s(25, 10_000 + t)), [false, false, false, false]);
  assert.deepEqual([5000, 5200, 5400].map((t) => s(25, 10_000 + t)), [false, false, true]);
});

test("walking, one knock, or slow separate knocks are not", () => {
  const walk = shakeDetector();
  for (let t = 0; t < 5000; t += 100) assert.equal(walk(7, 10_000 + t), false);
  const knock = shakeDetector(); // one jolt read many times over
  for (let t = 0; t < 80; t += 16) assert.equal(knock(30, 10_000 + t), false);
  const slow = shakeDetector();
  for (let t = 0; t < 6000; t += 800) assert.equal(slow(30, 10_000 + t), false);
});

test("strength leaves gravity out, whichever reading the phone gives", () => {
  assert.equal(joltStrength({ x: 3, y: 4, z: 0 }, null), 5);
  assert.ok(Math.abs(joltStrength({ x: null, y: null, z: null }, { x: 0, y: 9.81, z: 0 })) < 1e-9);
  assert.equal(joltStrength(null, null), 0);
});
