import type { ReactNode } from "react";
import { toneOf, type Tone } from "@/lib/delta";

export { toneOf, type Tone };

/* One look for every change the app reports (Data desk step 2, Nat 11 Dec): good is green with ▲,
 * bad is amber with ▼, none is plain. "Good" depends on the measure: more points is good, a bigger
 * rank number is bad, so the caller says which way is better. */

export const TONE_CLASS: Record<Tone, string> = {
  up: "text-[var(--up)]",
  down: "text-[var(--down)]",
  flat: "text-ink-soft",
};

/** A delta with its arrow. `children` is the figure as the caller formats it (no arrow, sign optional). */
export default function Delta({
  value,
  better = "higher",
  arrow = true,
  className = "",
  children,
  testId,
  tight = false,
}: {
  value: number;
  better?: "higher" | "lower";
  arrow?: boolean;
  className?: string;
  children: ReactNode;
  testId?: string;
  /** no space between arrow and figure, for a narrow column ("▲3") */
  tight?: boolean;
}) {
  const tone = toneOf(value, better);
  return (
    <span className={`${TONE_CLASS[tone]} ${className}`} data-tone={tone} data-testid={testId}>
      {arrow && tone !== "flat" && (
        <span aria-hidden="true" className="text-[0.62em] align-[0.12em]">
          {tone === "up" ? "▲" : "▼"}
          {tight ? "" : " "}
        </span>
      )}
      {arrow && tone !== "flat" && <span className="sr-only">{tone === "up" ? "up " : "down "}</span>}
      {children}
    </span>
  );
}
