"use client";

import type { PoolPlayer } from "@/lib/snapshots";
import { teamRuns } from "@/lib/playerStats";
import { Cell } from "./FixtureTicker";
import { runTargets } from "@/lib/runTargets";

const COLS = "grid-cols-[4.5rem_repeat(5,minmax(0,1fr))]";

/** Every team against its next few opponents, easiest run first, with the best and worst runs tagged.
 * For planning transfers, so it sits on the Scenarios tab, collapsed until wanted. */
export default function TeamFixtures({
  pool,
  firstGameweek,
  owned,
}: {
  pool: PoolPlayer[];
  firstGameweek: number;
  /** players already in your squad: not suggested as buys */
  owned?: number[];
}) {
  const { gameweeks, rows } = teamRuns(pool, firstGameweek, 5);
  if (rows.length === 0 || gameweeks.length === 0) return null;
  const easy = rows.filter((r) => r.tag === "easy").map((r) => r.team);
  const tough = rows.filter((r) => r.tag === "tough").map((r) => r.team);
  const targets = runTargets(pool, easy, gameweeks.length, new Set(owned ?? []));

  return (
    <details className="panel group p-3" data-testid="team-fixtures">
      <summary className="-my-3 flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block text-xs text-ink-faint transition-transform group-open:rotate-90 motion-reduce:transition-none">&#9656;</span>
          <span className="eyebrow">Team fixtures</span>
        </span>
        <span className="truncate text-xs text-ink-faint">{easy.length > 0 ? `easiest ${easy[0]} · next ${gameweeks.length} GW` : `next ${gameweeks.length} GW`}</span>
      </summary>
      <div className="mt-2" role="table" aria-label="Every team's next fixtures, easiest run first">
        <div className={`grid ${COLS} gap-x-1 pb-1`} role="row">
          <span role="columnheader"><span className="sr-only">Team</span></span>
          {gameweeks.map((g) => (
            <span key={g} role="columnheader" className="text-center font-mono text-xs font-bold tracking-wide text-ink-faint">
              GW{g}
            </span>
          ))}
        </div>
        {rows.map((r) => (
          <div key={r.team} className={`grid ${COLS} min-h-9 items-center gap-x-1 border-t border-line py-0.5`} role="row" data-team={r.team} data-tag={r.tag ?? ""}>
            <span role="rowheader" className="flex min-w-0 flex-col">
              <span className="font-mono text-xs font-bold text-ink">{r.team}</span>
              {r.tag && (
                <span className={`text-xs leading-tight ${r.tag === "easy" ? "text-[var(--accent)]" : "text-[var(--danger)]"}`}>
                  {r.tag === "easy" ? "easy run" : "tough run"}
                </span>
              )}
            </span>
            {r.cells.map((c, j) => (
              <span key={j} role="cell" className="min-w-0"><Cell cell={c} gw={gameweeks[j]} /></span>
            ))}
          </div>
        ))}
      </div>
      {targets.length > 0 && (
        <p className="mt-2 text-xs leading-snug text-ink-soft" data-testid="run-targets">
          Best buys on the easy runs by the model, players you own left out (xP over GW{gameweeks[0]}–{gameweeks[gameweeks.length - 1]}):{" "}
          {targets.map((t, i) => (
            <span key={t.team}>
              {i > 0 && " · "}
              <span className="font-mono text-ink-faint">{t.team}</span> <span className="text-ink">{t.webName}</span>{" "}
              <span className="whitespace-nowrap">
                <span className="font-mono text-ink">{t.total.toFixed(1)}</span> (£{t.price.toFixed(1)}m)
              </span>
            </span>
          ))}
        </p>
      )}
      <p className="mt-2 text-xs leading-snug text-ink-faint">
        Ordered by FPL&rsquo;s difficulty over the next {gameweeks.length} GW: each fixture counts more the easier it is, so a
        double helps and a blank hurts.{easy.length > 0 && ` Easiest: ${easy.join(", ")}.`}{tough.length > 0 && ` Toughest: ${tough.join(", ")}.`}
      </p>
    </details>
  );
}
