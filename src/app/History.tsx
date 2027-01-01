"use client";

import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type { SeasonHistory } from "@/lib/snapshots";
import { compactRank, rankSummary, rankY as rankYOf } from "@/lib/rankChart";
import Delta from "./Delta";

// Combo chart geometry: one column per gameweek, points as bars, overall
// rank as an overlaid line sharing the same horizontal scroll so the two
// series stay aligned regardless of how many gameweeks have been played.
const COL_W = 32; // bar width, px
const COL_GAP = 6; // px between columns
const COL_STEP = COL_W + COL_GAP;
const CHART_H = 112; // px, matches the old h-28 bar area
// the rank line stays between the points labels (top ~18 px) and the GW labels (bottom ~20 px), so a
// best or worst week never draws over a number
const LINE_TOP = 22;
const LINE_BOTTOM = 88;

const RECENT_ROWS = 3;

export default function History({ history }: { history: SeasonHistory }) {
  const [showAll, setShowAll] = useState(false);
  // open the chart on the latest gameweeks: the recent run is what matters, GW1 is a scroll away
  const scroller = useRef<HTMLDivElement>(null);
  const gws = history.gameweeks.filter((g) => g.gameweek != null && g.points != null);
  const seasonTotal = gws.length ? gws[gws.length - 1].totalPoints : null;
  const maxPts = Math.max(1, ...gws.map((g) => g.points ?? 0));

  const ranks = gws.map((g) => g.overallRank).filter((r): r is number => r != null);
  const summary = rankSummary(gws.map((g) => ({ gameweek: g.gameweek!, overallRank: g.overallRank ?? null })));

  // Rank line, log scale: best rank at the top. A fall from 56k to 242k is as big as 1M to 4M.
  const rMin = ranks.length ? Math.min(...ranks) : 0;
  const rMax = ranks.length ? Math.max(...ranks) : 1;
  const chartWidth = Math.max(1, gws.length) * COL_STEP - COL_GAP;
  const xCenter = (i: number) => i * COL_STEP + COL_W / 2;
  const rankY = (r: number) => rankYOf(r, rMin, rMax, LINE_TOP, LINE_BOTTOM);

  // before paint, so the chart never shows GW1 for a frame and then jumps. The card can mount
  // inside the Team tab's hidden half (0 px wide, so nothing to scroll): it scrolls to the end
  // again the first time it gets a width, unless the viewer has scrolled it themselves.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    if (typeof ResizeObserver === "undefined") return;
    // Some browsers (iOS Safari among them) reset a hidden scroller to 0, so remember where the
    // viewer left it: shown again, it goes back there, or to the latest week if they never scrolled
    // away from it.
    let saved: number | null = null; // null = at the latest week
    const onScroll = () => {
      if (el.clientWidth === 0) return;
      saved = el.scrollLeft < el.scrollWidth - el.clientWidth - 1 ? el.scrollLeft : null;
    };
    let wasHidden = el.clientWidth === 0;
    const ro = new ResizeObserver(() => {
      const hidden = el.clientWidth === 0;
      if (wasHidden && !hidden) el.scrollLeft = saved ?? el.scrollWidth;
      wasHidden = hidden;
    });
    ro.observe(el);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, [gws.length]);

  const rankPoints = gws
    .map((g, i) => (g.overallRank != null ? { x: xCenter(i), y: rankY(g.overallRank), g } : null))
    .filter((p): p is { x: number; y: number; g: (typeof gws)[number] } => p != null);
  const linePath = rankPoints.length >= 2 ? rankPoints.map((p) => `${p.x},${p.y}`).join(" ") : null;

  return (
    <div className="panel rise p-4" data-testid="history">
      <div className="flex items-baseline justify-between">
        <h2 className="font-mono text-[15px] font-bold tracking-[0.12em] text-ink">HISTORY</h2>
        {seasonTotal != null && (
          <span className="text-xs text-ink-soft">
            season <span className="stat text-ink">{seasonTotal}</span> pts
          </span>
        )}
      </div>

      {summary && (
        <p data-testid="rank-summary" className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-ink-soft">
          <span>
            <span className="stat text-ink">{compactRank(summary.current)}</span> overall
          </span>
          {summary.recent && (
            <Delta value={summary.recent.gained} testId="rank-recent">
              {compactRank(Math.abs(summary.recent.gained))} in {summary.recent.weeks} GWs
            </Delta>
          )}
          {summary.best && (
            <span data-testid="rank-best">
              best {compactRank(summary.best.rank)} (GW{summary.best.gameweek})
            </span>
          )}
          {summary.season && <span className="text-ink-faint">from {compactRank(summary.season.from)}</span>}
        </p>
      )}

      {gws.length > 0 ? (
        <>
          <div className="mt-3 rounded-xl border border-line bg-white/[0.02] p-3">
            {/* points per gameweek (bars) with overall rank overlaid as a line —
               both series share one horizontally-scrolling coordinate space so
               a gameweek's bar and its rank point never drift out of alignment. */}
            {/* focusable so a keyboard can scroll the weeks (axe: scrollable-region-focusable) */}
            <div
              ref={scroller}
              data-testid="history-scroller"
              tabIndex={0}
              role="region"
              aria-label="Points and rank by gameweek, scrolls sideways"
              className="overflow-x-auto rounded-[var(--r-small)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <div className="relative" style={{ width: chartWidth, height: CHART_H }}>
                <div className="flex h-full gap-1.5">
                  {gws.map((g) => (
                    <div key={g.gameweek} className="flex h-full w-8 shrink-0 flex-col items-center">
                      <span className="font-mono text-xs text-ink-soft">{g.points}</span>
                      <div className="flex w-full flex-1 items-end pt-1">
                        <div
                          className="w-full rounded-t bg-gradient-to-t from-[color-mix(in_srgb,var(--accent)_55%,transparent)] to-[var(--accent)]"
                          style={{ height: `${Math.max(4, ((g.points ?? 0) / maxPts) * 100)}%` }}
                        />
                      </div>
                      <span className="mt-1 text-[12px] text-ink-faint">GW{g.gameweek}</span>
                    </div>
                  ))}
                </div>

                {linePath && (
                  <svg
                    viewBox={`0 0 ${chartWidth} ${CHART_H}`}
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    <polyline
                      points={linePath}
                      fill="none"
                      stroke="var(--accent-2)"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {rankPoints.map((p) => (
                      <circle key={p.g.gameweek} cx={p.x} cy={p.y} r="2.2" fill="var(--accent-2)">
                        <title>
                          GW{p.g.gameweek}: rank {compactRank(p.g.overallRank)}
                        </title>
                      </circle>
                    ))}
                  </svg>
                )}
              </div>
            </div>

            <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-xs">
              <span className="flex items-center gap-3 text-ink-faint">
                <span>
                  <span className="inline-block h-2 w-2 rounded-[2px] bg-[var(--accent)] align-middle" />{" "}
                  GW points
                </span>
                <span>
                  <span className="inline-block h-0.5 w-3 rounded-full bg-[var(--accent-2)] align-middle" />{" "}
                  overall rank
                </span>
              </span>
              <span className="text-ink-faint">rank: log scale</span>
            </div>
          </div>

          <ul id="history-rows" className="mt-3 divide-y divide-line text-xs">
            {[...gws].reverse().slice(0, showAll ? undefined : RECENT_ROWS).map((g) => {
              const vsAvg = g.average != null && g.points != null ? g.points - g.average : null;
              // the week before, for how far the overall rank moved (a smaller number is better)
              const prev = gws[gws.indexOf(g) - 1];
              const moved = prev?.overallRank != null && g.overallRank != null ? prev.overallRank - g.overallRank : null;
              const vsTop = g.top1k != null && g.points != null ? Math.round(g.points - g.top1k) : null;
              return (
                <li key={g.gameweek} className="flex items-start gap-3 py-1.5">
                  <span className="w-9 font-mono text-ink-faint">GW{g.gameweek}</span>
                  <span className="stat w-8 text-ink">{g.points}</span>
                  {vsAvg != null && (
                    <span className="w-16 whitespace-nowrap" data-testid="history-row-vs-avg" title={`FPL average ${g.average}${g.highest != null ? `, highest ${g.highest}` : ""}`}>
                      <Delta value={vsAvg} tight>
                        {vsAvg === 0 ? "±0" : Math.abs(vsAvg)}
                      </Delta>
                      <span className="text-ink-faint"> vs avg</span>
                    </span>
                  )}
                  {/* a hit is a cost, not an error: the amber of every other bad number (red is for errors) */}
                  {g.hit > 0 && <span className="text-[var(--down)]">−{g.hit}</span>}
                  {/* each figure keeps its label: at 360px "rank" ended one line and "193k" began the next */}
                  <span className="min-w-0 flex-1 text-ink-faint" data-testid="history-row-detail">
                    {[
                      `rank ${compactRank(g.overallRank)}`,
                      `bench ${g.benchPoints ?? "—"}`,
                      ...(vsTop != null ? ["top 1k"] : []),
                    ].map((part, i) => (
                      // the separator sits outside the unbreakable part, so lines break between figures
                      <Fragment key={part}>
                        {i > 0 && " · "}
                        {/* inline-block: one box, with its arrow inside, that never breaks across lines */}
                        <span className="inline-block whitespace-nowrap">
                          {part}
                          {i === 2 && vsTop != null && (
                            <>
                              {" "}
                              <Delta value={vsTop} tight testId="history-row-vs-top1k">
                                {vsTop === 0 ? "±0" : Math.abs(vsTop)}
                              </Delta>
                            </>
                          )}
                          {i === 0 && moved != null && moved !== 0 && (
                            <>
                              {" "}
                              <Delta value={moved} tight testId="history-row-rank-move">
                                {compactRank(Math.abs(moved))}
                              </Delta>
                            </>
                          )}
                        </span>
                      </Fragment>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
          {gws.length > RECENT_ROWS && (
            <button
              type="button"
              aria-expanded={showAll}
              aria-controls="history-rows"
              onClick={() => setShowAll((a) => !a)}
              className="mt-1 inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-line text-xs font-medium text-ink-soft hover:border-border-strong"
            >
              {showAll ? "Show fewer" : `Show all ${gws.length} gameweeks`}
            </button>
          )}
        </>
      ) : (
        <p className="mt-3 text-xs text-ink-soft">No gameweeks recorded yet this season.</p>
      )}

      {history.seasons.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
          {history.seasons.map((s, i) => (
            <span key={s.season ?? i} className="chip">
              {s.season} · {s.totalPoints?.toLocaleString() ?? "—"} · {compactRank(s.rank)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
