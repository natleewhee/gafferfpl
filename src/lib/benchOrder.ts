/* Is your bench in the right order? FPL brings subs on in bench order (GK slot apart), so a weaker
 * or shakier outfield player sitting ahead of a stronger one costs points whenever a starter blanks.
 * Reads YOUR bench (last week's order, what FPL carries over unless you change it), not the model's. */

export type BenchPlayer = { id: number; webName: string; xp: number | null; minutesRisk: boolean; chance: number | null };
export type BenchFix = { ahead: BenchPlayer; behind: BenchPlayer; reason: string };

/** The xP gap that makes a swap worth flagging: below it the order is a coin-flip. */
export const BENCH_XP_GAP = 0.5;

const shaky = (p: BenchPlayer) => p.minutesRisk || (p.chance != null && p.chance < 75);

/** The first outfield pair that should swap, or null when the order already holds up. */
export function benchOrderFix(outfield: BenchPlayer[]): BenchFix | null {
  for (let i = 0; i < outfield.length; i++) {
    for (let j = i + 1; j < outfield.length; j++) {
      const a = outfield[i];
      const b = outfield[j];
      if (a.xp == null || b.xp == null) continue;
      const better = b.xp - a.xp >= BENCH_XP_GAP;
      const safer = shaky(a) && !shaky(b) && b.xp >= a.xp;
      if (better || safer) {
        const why = [
          better ? `${b.xp.toFixed(1)} xP vs ${a.xp.toFixed(1)}` : null,
          shaky(a) && !shaky(b) ? `${a.webName} is a minutes risk` : null,
        ].filter(Boolean);
        return { ahead: a, behind: b, reason: why.join("; ") };
      }
    }
  }
  return null;
}
