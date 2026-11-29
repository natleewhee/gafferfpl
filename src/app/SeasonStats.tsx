"use client";

import { useId, useState } from "react";
import type { CaptainWeek, SeasonHistory } from "@/lib/snapshots";
import { seasonSummary } from "@/lib/playerStats";
import Sparkline from "./Sparkline";

function Tile({ label, value, note, testId }: { label: string; value: string; note?: string; testId: string }) {
  return (
    <div className="rounded-xl border border-line bg-white/[0.02] p-2.5" data-testid={testId}>
      <div className="eyebrow text-xs">{label}</div>
      <div className="stat mt-0.5 text-xl leading-tight text-ink">{value}</div>
      {note && <div className="mt-0.5 text-xs leading-snug text-ink-faint">{note}</div>}
    </div>
  );
}

/** The season in a few numbers: average and best/worst week, points left on the bench, transfers
 * and hits, and (for the app's own team, the only one whose weekly picks are kept) how the armband went. */
export default function SeasonStats({ history, captainWeeks }: { history: SeasonHistory; captainWeeks?: CaptainWeek[] | null }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const s = seasonSummary(history.gameweeks, captainWeeks);
  if (!s) return null;
  const c = s.captain;
  const weeks = captainWeeks ?? [];

  return (
    <div className="panel rise p-4" data-testid="season-stats">
      <h2 className="font-mono text-[13px] font-bold tracking-[0.12em] text-ink">YOUR SEASON</h2>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Tile
          testId="season-average"
          label="Average"
          value={`${s.average} pts`}
          note={s.best && s.worst ? `best GW${s.best.gameweek} ${s.best.points} · worst GW${s.worst.gameweek} ${s.worst.points}` : undefined}
        />
        <Tile testId="season-bench" label="Left on the bench" value={`${s.benchPoints} pts`} note={`over ${s.weeks} GW`} />
        <Tile
          testId="season-transfers"
          label="Transfers"
          value={`${s.transfers}`}
          note={s.hitPoints > 0 ? `−${s.hitPoints} pts in hits, ${s.hitWeeks} ${s.hitWeeks === 1 ? "week" : "weeks"}` : "no hits taken"}
        />
        {c ? (
          <Tile
            testId="season-captain"
            label="Armband"
            value={`+${c.extraPoints} pts`}
            note={`top scorer picked ${c.bestPicked} of ${c.weeks} · ${c.missed} pts missed`}
          />
        ) : (
          <Tile testId="season-weeks" label="Gameweeks" value={`${s.weeks}`} note="played so far" />
        )}
      </div>

      {c && weeks.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="eyebrow">Captain each GW</span>
            <span className="flex items-center gap-3 text-xs text-ink-faint">
              <span><span className="inline-block h-0.5 w-3 rounded-full bg-[var(--accent)] align-middle" /> yours</span>
              <span><span className="inline-block w-3 border-t border-dashed border-[var(--ink-soft)] align-middle" /> best in XI</span>
            </span>
          </div>
          <Sparkline
            className="mt-1.5"
            series={[
              { values: weeks.map((w) => w.bestPoints), color: "var(--ink-soft)", dashed: true },
              { values: weeks.map((w) => w.captainPoints), color: "var(--accent)" },
            ]}
          />
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((o) => !o)}
            className="mt-1 inline-flex min-h-11 items-center text-xs font-medium text-ink-soft underline-offset-2 hover:underline"
          >
            {open ? "Hide the weeks" : "Show the weeks"}
          </button>
          <ul id={listId} hidden={!open} className="divide-y divide-line text-xs">
            {[...weeks].reverse().map((w) => (
              <li key={w.gameweek} className="flex items-center gap-3 py-1.5">
                <span className="w-9 font-mono text-ink-faint">GW{w.gameweek}</span>
                <span className="min-w-0 flex-1 truncate text-ink">
                  {w.captain} {w.captainPoints}
                  {w.multiplier === 3 && <span className="text-ink-faint"> (TC)</span>}
                </span>
                <span className={`truncate ${w.captainPoints >= w.bestPoints ? "text-[var(--accent)]" : "text-ink-faint"}`}>
                  {w.captainPoints >= w.bestPoints ? "top scorer" : `best ${w.best} ${w.bestPoints}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
