"use client";

import { useId, useState } from "react";
import type { PriceWatch } from "@/lib/snapshots";
import { marketRows, minutesLine, recentRows, recentSummary, versusExpected } from "@/lib/playerStats";
import Sparkline from "./Sparkline";

type RecentInput = {
  recentPoints?: (number | null)[];
  recentMinutes?: (number | null)[];
  recentExpected?: (number | null)[];
};

/** The player sheet's "last few weeks": points against the model's own pre-deadline xP as a
 * sparkline, a line each on the gap and on minutes, and the week-by-week numbers behind a tap. */
export function RecentForm({ player, gameweeks }: { player: RecentInput; gameweeks?: number[] }) {
  const [open, setOpen] = useState(false);
  const tableId = useId();
  const rows = recentRows(gameweeks, player);
  if (rows.length === 0) return null;
  const s = recentSummary(rows);
  const gap = versusExpected(s);
  const mins = minutesLine(s, rows);
  const hasExpected = s.compared > 0;

  return (
    <section className="mt-4 border-t border-line pt-3" data-testid="recent-form" aria-label={`Last ${rows.length} gameweeks`}>
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="eyebrow">Last {rows.length} GW</h4>
        <span className="flex items-center gap-3 text-xs text-ink-faint">
          <span><span className="inline-block h-0.5 w-3 rounded-full bg-[var(--accent)] align-middle" /> points</span>
          {hasExpected && (
            <span><span className="inline-block w-3 border-t border-dashed border-[var(--ink-soft)] align-middle" /> expected</span>
          )}
        </span>
      </div>
      <Sparkline
        className="mt-1.5"
        series={[
          ...(hasExpected ? [{ values: rows.map((r) => r.expected), color: "var(--ink-soft)", dashed: true }] : []),
          { values: rows.map((r) => (r.points == null && (r.minutes ?? 0) === 0 ? 0 : r.points)), color: "var(--accent)" },
        ]}
      />
      {gap && <p className="mt-1.5 text-xs text-ink-soft" data-testid="recent-vs-expected">{gap}</p>}
      {mins && <p className="mt-0.5 text-xs text-ink-soft" data-testid="recent-minutes">{mins}</p>}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={tableId}
        onClick={() => setOpen((o) => !o)}
        className="mt-1 inline-flex min-h-11 items-center text-xs font-medium text-ink-soft underline-offset-2 hover:underline"
      >
        {open ? "Hide the weeks" : "Show the weeks"}
      </button>
      <table id={tableId} hidden={!open} className="w-full text-xs">
        <thead>
          <tr className="text-ink-faint">
            <th scope="col" className="py-1 text-left font-normal">GW</th>
            <th scope="col" className="py-1 text-right font-normal">Pts</th>
            {hasExpected && <th scope="col" className="py-1 text-right font-normal">xP</th>}
            <th scope="col" className="py-1 text-right font-normal">Min</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--line)] font-mono tabular-nums">
          {[...rows].reverse().map((r, i) => (
            <tr key={r.gameweek ?? `w${i}`}>
              <td className="py-1 text-ink-faint">{r.gameweek != null ? `GW${r.gameweek}` : "—"}</td>
              <td className="py-1 text-right text-ink">{r.points ?? "—"}</td>
              {hasExpected && <td className="py-1 text-right text-ink-soft">{r.expected != null ? r.expected.toFixed(1) : "—"}</td>}
              <td className="py-1 text-right text-ink-soft">{r.minutes != null ? `${r.minutes}′` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Ownership, this week's net transfers and the price direction, from FPL's own figures. */
export function Market({ player }: { player: { selectedByPercent?: number | null; price?: number | null; priceWatch?: PriceWatch | null } }) {
  const rows = marketRows(player);
  if (rows.length === 0) return null;
  return (
    <section className="mt-4 border-t border-line pt-3" data-testid="market" aria-label="Market">
      <h4 className="eyebrow">Market</h4>
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-ink-faint">{r.label}</dt>
            <dd
              className={`text-right ${r.tone === "up" ? "text-[var(--accent)]" : r.tone === "down" ? "text-[var(--danger)]" : "text-ink"}`}
            >
              {r.tone === "up" && <span aria-hidden>▲ </span>}
              {r.tone === "down" && <span aria-hidden>▼ </span>}
              {r.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
