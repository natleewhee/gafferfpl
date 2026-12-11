"use client";

import { recapCaptainLine, recapVsHeadline, type RecapVsField, type RecapVsLine } from "@/lib/recapVsField";
import FormSparkline from "./FormSparkline";

/* The recap's "Vs the Top 1k": the final gap, the captain call, and the players who gained or cost the
 * most ground, in points. The finished-gameweek twin of the Live tab's Vs the field card. */

const signed = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}`;

export default function RecapVsFieldSection({
  v,
  form = [],
}: {
  v: RecapVsField;
  /** the manager's points over the weeks up to this recap's, for the sparkline beside the headline */
  form?: { gameweek: number; points: number }[];
}) {
  const head = recapVsHeadline(v);
  const captain = recapCaptainLine(v);
  const line = (l: RecapVsLine, tone: "gain" | "loss", testId: string) => (
    <li key={l.name} className="flex min-h-6 items-baseline gap-1.5" data-testid={testId}>
      <span className={`w-11 shrink-0 font-mono font-semibold ${tone === "gain" ? "text-[var(--up)]" : "text-[var(--down)]"}`}>
        {signed(l.effect)}
      </span>
      <span className="min-w-0 truncate text-ink">{l.name}</span>
      <span className="shrink-0 text-ink-faint">{l.points}</span>
    </li>
  );

  return (
    <section aria-labelledby="recap-vs-h" data-testid="recap-vs" className="space-y-2 border-t border-line pt-3 text-xs">
      <h3 id="recap-vs-h" className="eyebrow">
        Vs the {v.label}
      </h3>
      <div className="flex items-end gap-3">
        {/* scoreboard figure (Data desk step 2): mono, with the manager's form up to this week beside it */}
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2" data-testid="recap-vs-delta">
          <span
            className={`font-mono text-3xl font-bold leading-none tracking-tight tabular-nums ${head.sign > 0 ? "text-[var(--up)]" : head.sign < 0 ? "text-[var(--down)]" : "text-ink"}`}
          >
            {head.value}
          </span>
          <span className="text-ink-soft">{head.text}</span>
        </p>
        {form.length >= 2 && (
          <FormSparkline series={form} caption={`your GW${form[0].gameweek}–${form[form.length - 1].gameweek}`} />
        )}
      </div>
      <p className="font-mono font-semibold text-ink-soft" data-testid="recap-vs-line">
        You {v.me}
        {v.hit > 0 && <span className="font-normal text-ink-faint"> (after a {v.hit}-pt hit)</span>} · {v.label} {v.average.toFixed(1)}
      </p>
      {captain && (
        <p className="text-ink-soft" data-testid="recap-vs-captain">
          {captain}
        </p>
      )}
      {(v.gained.length > 0 || v.lost.length > 0) && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <h4 className="font-medium text-ink-faint">Gained on them</h4>
            {v.gained.length ? <ul className="mt-1 space-y-0.5">{v.gained.map((l) => line(l, "gain", "recap-vs-gained"))}</ul> : <p className="mt-1 text-ink-faint">Nothing.</p>}
          </div>
          <div>
            <h4 className="font-medium text-ink-faint">Cost you</h4>
            {v.lost.length ? <ul className="mt-1 space-y-0.5">{v.lost.map((l) => line(l, "loss", "recap-vs-lost"))}</ul> : <p className="mt-1 text-ink-faint">Nothing.</p>}
          </div>
        </div>
      )}
      <p className="leading-snug text-ink-faint">
        Points each player won or lost you against the {v.label} ({v.n.toLocaleString()} managers): his points × (your
        multiplier − their effective ownership). Their ownership is from the deadline, so their own auto-subs are not counted.
      </p>
    </section>
  );
}
