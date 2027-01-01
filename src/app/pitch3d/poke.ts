/* Poking the 3D pitch: blast the ball, keepy-uppies, and knocking everyone over. Pure functions
 * of time, like moves.ts and passes.ts, so they can be tested without three.js. */

import { BALL_REST_Y } from "./passes";
import { clamp01, ease, restingPose, type Pose } from "./moves";

/* ---------- keepy-uppies ---------- */

type Touch = "footR" | "footL" | "kneeR" | "kneeL" | "head";
export const TOUCHES: readonly Touch[] = ["footR", "footL", "footR", "kneeR", "kneeL", "footR", "head", "head", "footL", "kneeR", "head"];
/** When the ball is flicked up, and the time between touches after that. */
const FIRST_TOUCH = 0.55;
const TOUCH_GAP = 0.46;
const LAST_FLIGHT = 1.1; // the last header goes high and drops in front of him
const lastTouchAt = FIRST_TOUCH + (TOUCHES.length - 1) * TOUCH_GAP;
export const JUGGLE_SECONDS = lastTouchAt + LAST_FLIGHT;

type P3 = { x: number; y: number; z: number };
/** Where the ball is met, in the player's own frame (he faces +z, unscaled). */
const MET: Record<Touch, P3> = {
  footR: { x: 0.22, y: 0.82, z: 0.78 },
  footL: { x: -0.22, y: 0.82, z: 0.78 },
  kneeR: { x: 0.2, y: 1.42, z: 0.55 },
  kneeL: { x: -0.2, y: 1.42, z: 0.55 },
  head: { x: 0, y: 3.2, z: 0.12 },
};
const GROUND: P3 = { x: 0.2, y: BALL_REST_Y, z: 0.8 };
const LANDING: P3 = { x: 0.2, y: BALL_REST_Y, z: 1.3 };

/** The ball during keepy-uppies, t seconds in, relative to the player's spot. */
export function juggleBall(t: number): P3 {
  const arc = (a: P3, b: P3, k: number, lift: number): P3 => ({
    x: a.x + (b.x - a.x) * k,
    y: a.y + (b.y - a.y) * k + lift * 4 * k * (1 - k),
    z: a.z + (b.z - a.z) * k,
  });
  if (t <= FIRST_TOUCH) return arc(GROUND, MET[TOUCHES[0]], clamp01(t / FIRST_TOUCH), 0.5);
  if (t >= lastTouchAt) return arc(MET[TOUCHES[TOUCHES.length - 1]], LANDING, clamp01((t - lastTouchAt) / LAST_FLIGHT), 1.5);
  const i = Math.floor((t - FIRST_TOUCH) / TOUCH_GAP);
  return arc(MET[TOUCHES[i]], MET[TOUCHES[i + 1]], (t - FIRST_TOUCH) / TOUCH_GAP - i, 0.75);
}

/** His pose during keepy-uppies: the limb that meets the ball swings up to it and back down. */
export function jugglePose(t: number): Pose {
  const p = restingPose();
  const out = 1 - clamp01((t - lastTouchAt - 0.2) / 0.5); // arms come down after the last touch
  p.armL.z = -0.65 * out * ease(t / 0.3);
  p.armR.z = 0.65 * out * ease(t / 0.3);
  TOUCHES.forEach((kind, i) => {
    const k = 1 - Math.abs(t - (FIRST_TOUCH + i * TOUCH_GAP)) / (TOUCH_GAP * 0.62);
    if (k <= 0) return;
    const e = ease(k);
    if (kind === "head") {
      p.bodyY += 0.14 * e;
      p.bodyRx -= 0.1 * e;
      return;
    }
    const right = kind.endsWith("R");
    const knee = kind.startsWith("knee");
    const hip = right ? p.hipR : p.hipL;
    hip.x += (knee ? -1.5 : -0.85) * e;
    if (right) p.kneeRx += (knee ? 1.6 : 0.35) * e;
    else p.kneeLx += (knee ? 1.6 : 0.35) * e;
  });
  p.burst = t >= lastTouchAt;
  return p;
}

/* ---------- falling over ---------- */

const TOPPLE = 0.42;
const DOWN = 1.1;
const GET_UP = 0.7;
export const FALL_SECONDS = TOPPLE + DOWN + GET_UP;

/** Flat on his back, legs kicking, then up again. `yaw` is the way he is turned as he goes. */
export function fallPose(t: number, yaw: number): Pose {
  const p = restingPose();
  if (t < 0 || t >= FALL_SECONDS) return p;
  const k = t < TOPPLE ? (t / TOPPLE) ** 2 : t < TOPPLE + DOWN ? 1 : 1 - ease((t - TOPPLE - DOWN) / GET_UP);
  const thud = t > TOPPLE && t < TOPPLE + 0.25 ? 0.16 * Math.sin(((t - TOPPLE) / 0.25) * Math.PI) : 0;
  p.yaw = yaw * ease(k);
  p.bodyRx = -1.5 * k + thud;
  p.bodyY = 0.42 * k + thud;
  p.armL.z = -1.5 * k;
  p.armR.z = 1.5 * k;
  const kick = t < TOPPLE + DOWN ? k : 0;
  p.hipL.x = -0.55 * k + 0.35 * kick * Math.sin(t * 13);
  p.hipR.x = -0.55 * k - 0.35 * kick * Math.sin(t * 13);
  p.kneeLx = 0.6 * k;
  p.kneeRx = 0.6 * k;
  return p;
}

/** The turn that makes a man fall the way something hit him (dx, dz is its direction of travel). */
export const fallYaw = (dx: number, dz: number): number => Math.atan2(-dx, -dz);

/* ---------- blasting the ball ---------- */

export type Loose = { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number };
export const BLAST_SECONDS = 3.4;
const GRAVITY = 20;
/** The advertising boards: the ball comes back off them. */
const WALL_X = 10.4;
const WALL_Z = 16.4;

/** A tap on the ball. dx, dy: from the finger to the middle of the ball in pixels (y down), so it
 * flies away from the finger; a dead-centre tap sends it up the screen. */
export function blastFrom(at: { x: number; y: number; z: number }, dx: number, dy: number): Loose {
  const ax = dx / 14;
  const az = dy / 14 - 0.8;
  const n = Math.hypot(ax, az);
  const [ux, uz] = n < 0.05 ? [0, -1] : [ax / n, az / n];
  return { ...at, vx: ux * 15, vy: 9.5, vz: uz * 15, t: 0 };
}

/** One step of a loose ball: gravity, bounces off the grass and the boards, and grass slowing it. */
export function stepLoose(b: Loose, dt: number): Loose {
  const n = { ...b, t: b.t + dt, vy: b.vy - GRAVITY * dt };
  n.x += n.vx * dt;
  n.y += n.vy * dt;
  n.z += n.vz * dt;
  if (n.y < BALL_REST_Y) {
    n.y = BALL_REST_Y;
    n.vy = n.vy < -2 ? -n.vy * 0.62 : 0;
    if (n.vy === 0) {
      const drag = Math.exp(-1.6 * dt);
      n.vx *= drag;
      n.vz *= drag;
    }
  }
  if (Math.abs(n.x) > WALL_X) {
    n.x = Math.sign(n.x) * WALL_X;
    n.vx *= -0.75;
  }
  if (Math.abs(n.z) > WALL_Z) {
    n.z = Math.sign(n.z) * WALL_Z;
    n.vz *= -0.75;
  }
  return n;
}

export const looseDone = (b: Loose) => b.t >= BLAST_SECONDS || (b.y <= BALL_REST_Y && Math.hypot(b.vx, b.vz) < 1.2);

/** Does the loose ball take this man out? Only a quick ball below head height does. */
export function knocks(b: Loose, x: number, z: number): boolean {
  return b.t > 0.08 && b.y < 2.8 && Math.hypot(b.vx, b.vz) > 5 && Math.hypot(b.x - x, b.z - z) < 0.95;
}
