import test from "node:test";
import assert from "node:assert/strict";
import { blastFrom, BLAST_SECONDS, FALL_SECONDS, fallPose, fallYaw, JUGGLE_SECONDS, juggleBall, jugglePose, knocks, looseDone, stepLoose } from "@/app/pitch3d/poke";
import { BALL_REST_Y } from "@/app/pitch3d/passes";
import { restingPose } from "@/app/pitch3d/moves";

const near = (a: number, b: number, eps: number, what = "") => assert.ok(Math.abs(a - b) < eps, `${what} ${a} is not close to ${b}`);

test("keepy-uppies: the ball never jumps or goes under the grass, and ends on it", () => {
  let last = juggleBall(0);
  for (let t = 0.01; t <= JUGGLE_SECONDS; t += 0.01) {
    const b = juggleBall(t);
    assert.ok(b.y >= BALL_REST_Y - 1e-9);
    near(Math.hypot(b.x - last.x, b.y - last.y, b.z - last.z), 0, 0.2, `step at ${t}`);
    last = b;
  }
  near(juggleBall(JUGGLE_SECONDS).y, BALL_REST_Y, 1e-6);
});

test("keepy-uppies and a fall both end standing at rest", () => {
  for (const end of [jugglePose(JUGGLE_SECONDS - 1e-6), fallPose(FALL_SECONDS - 1e-6, 1)]) {
    const rest = restingPose();
    for (const k of ["dz", "yaw", "bodyY", "bodyRx", "kneeLx", "kneeRx"] as const) near(end[k], rest[k], 0.01, k);
    for (const k of ["armL", "armR", "hipL", "hipR"] as const) near(Math.hypot(end[k].x, end[k].z), 0, 0.01, k);
  }
});

test("a fallen player is flat on his back, falling the way the ball was going", () => {
  near(fallPose(1, 0).bodyRx, -Math.PI / 2, 0.1);
  near(fallYaw(0, -5), 0, 1e-9); // hit from the front: straight back
  // his head ends up at -z turned by yaw, which should be the ball's direction
  const yaw = fallYaw(3, 0);
  near(-Math.sin(yaw), 1, 1e-9);
});

test("a blast goes away from the finger, stays inside the boards and comes to an end", () => {
  const at = { x: 0, y: BALL_REST_Y, z: 0 };
  assert.ok(blastFrom(at, 20, 0).vx > 0);
  assert.ok(blastFrom(at, -20, 0).vx < 0);
  assert.ok(blastFrom(at, 0, 0).vz < 0, "dead centre goes up the pitch");
  for (const [dx, dy] of [[20, 0], [-20, 5], [0, 0], [3, 25]]) {
    let b = blastFrom(at, dx, dy);
    let n = 0;
    while (!looseDone(b) && n++ < 1000) {
      b = stepLoose(b, 1 / 60);
      assert.ok(Math.abs(b.x) <= 10.4 && Math.abs(b.z) <= 16.4 && b.y >= BALL_REST_Y);
    }
    assert.ok(b.t <= BLAST_SECONDS + 0.05);
  }
});

test("only a quick, low ball knocks a player over", () => {
  const fast = { x: 0, y: 1, z: 0, vx: 12, vy: 0, vz: 0, t: 0.5 };
  assert.equal(knocks(fast, 0.5, 0), true);
  assert.equal(knocks({ ...fast, y: 4 }, 0.5, 0), false);
  assert.equal(knocks({ ...fast, vx: 2 }, 0.5, 0), false);
  assert.equal(knocks(fast, 3, 0), false);
});
