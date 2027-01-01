/* Shaking the phone knocks the players on the 3D pitch over. Android reports motion straight away;
 * an iPhone only after the person allows it, which it lets a page ask for from a tap, so the menu's
 * "Shake the players" asks. */

const JOLT = 15; // m/s² without gravity: well past walking or putting the phone down
const JOLTS = 3;
const WITHIN_MS = 900;
const REST_MS = 3500; // and then not again for a while

/** Feed it the strength of each motion reading; true once when it adds up to a shake. */
export function shakeDetector(): (strength: number, now: number) => boolean {
  let jolts: number[] = [];
  let quietUntil = 0;
  return (strength, now) => {
    if (now < quietUntil || !(strength >= JOLT)) return false;
    // readings come every 16ms or so: one swing of the arm is one jolt
    if (jolts.length && now - jolts[jolts.length - 1] < 90) return false;
    jolts = [...jolts.filter((t) => now - t < WITHIN_MS), now];
    if (jolts.length < JOLTS) return false;
    jolts = [];
    quietUntil = now + REST_MS;
    return true;
  };
}

type Axes = { x: number | null; y: number | null; z: number | null } | null;
/** How hard the phone is being moved. Some phones only report it with gravity included. */
export function joltStrength(acc: Axes, withGravity: Axes): number {
  if (acc && acc.x != null) return Math.hypot(acc.x, acc.y ?? 0, acc.z ?? 0);
  if (withGravity && withGravity.x != null) return Math.abs(Math.hypot(withGravity.x, withGravity.y ?? 0, withGravity.z ?? 0) - 9.81);
  return 0;
}

/** Calls back on each shake, until the returned function is called. */
export function onShake(cb: () => void): () => void {
  const shaken = shakeDetector();
  const listen = (e: DeviceMotionEvent) => {
    if (shaken(joltStrength(e.acceleration, e.accelerationIncludingGravity), Date.now())) cb();
  };
  window.addEventListener("devicemotion", listen);
  return () => window.removeEventListener("devicemotion", listen);
}

const ASKED = "gaffer:shake-players";
const KEEP_MS = 5000;
let askedAt = 0;

/** The menu's "Shake the players": the pitch on screen takes it, or the next one to come up. */
export function askShake() {
  askedAt = Date.now();
  window.dispatchEvent(new Event(ASKED));
}
/** True for the first pitch to ask, if a shake was asked for in the last few seconds. */
export function takeShake(): boolean {
  const ok = Date.now() - askedAt < KEEP_MS;
  askedAt = 0;
  return ok;
}
export function onShakeAsked(cb: () => void): () => void {
  window.addEventListener(ASKED, cb);
  return () => window.removeEventListener(ASKED, cb);
}

/** iPhone: ask to read motion. Must be called from a tap. Elsewhere there is nothing to ask. */
export async function allowShake(): Promise<void> {
  try {
    const ask = (window.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> } | undefined)?.requestPermission;
    await ask?.();
  } catch {
    // said no, or not from a tap: the menu button still works
  }
}
