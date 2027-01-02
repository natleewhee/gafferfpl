import type { PriceWatch } from "./snapshots";

/** How close FPL's own progress figure must be to +/-100 before we call a move
 * "near". A judgement call, not an FPL rule: in a typical build only a handful
 * of the ~670 players sit beyond +/-90. */
export const NEAR_PERCENT = 90;

export type PriceSignal = "rise" | "fall" | null;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** FPL's own signal for one player: "rise" or "fall" when its progress figure
 * is near +/-100, or its next-update bucket is +/-4 or beyond. Null otherwise
 * (including malformed or absent data). */
export function priceSignal(w: PriceWatch | null | undefined): PriceSignal {
  if (!w || !finite(w.percent)) return null;
  const lk = finite(w.likelihood) ? w.likelihood : 0;
  if (w.percent >= NEAR_PERCENT || lk >= 4) return "rise";
  if (w.percent <= -NEAR_PERCENT || lk <= -4) return "fall";
  return null;
}

/** Net transfers as a short signed figure: 950, +10k, +1.2m. */
export const compact = (n: number) => {
  const a = Math.abs(n);
  let v: string;
  if (a >= 999_500) v = `${(a / 1_000_000).toFixed(1)}m`;
  else if (a >= 1000) v = `${Math.round(a / 1000)}k`;
  else v = `${Math.round(a)}`;
  return `${n < 0 ? "-" : "+"}${v}`;
};
