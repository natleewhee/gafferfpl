/* One rule for every change the app reports (Data desk step 2): good is "up" (green ▲), bad is
 * "down" (amber ▼), none is "flat". More points is good; a bigger rank number is bad, so the caller
 * says which way is better. */
export type Tone = "up" | "down" | "flat";

export function toneOf(value: number, better: "higher" | "lower" = "higher"): Tone {
  if (!Number.isFinite(value) || value === 0) return "flat";
  const good = better === "higher" ? value > 0 : value < 0;
  return good ? "up" : "down";
}
