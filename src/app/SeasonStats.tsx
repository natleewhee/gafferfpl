"use client";

import { FoldArrow, Note } from "./Fold";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { trophies as trophiesFrom } from "@/lib/trophies";
import TrophyRoom from "./TrophyRoom";
import type { CaptainWeek, SeasonHistory } from "@/lib/snapshots";
import { seasonSummary } from "@/lib/playerStats";
import Sparkline from "./Sparkline";
import type { ArmbandVsModel } from "@/lib/armbandVsModel";
import { WINDOW, type TransferPayback } from "@/lib/transferPayback";

function Tile({ label, value, note, testId }: { label: string; value: string; note?: string; testId: string }) {
  return (
    <div className="rounded-xl border border-line bg-white/[0.02] p-2.5" data-testid={testId}>
      <div className="eyebrow">{label}</div>
      <div className="stat mt-0.5 text-xl leading-tight text-ink">{value}</div>
      {note && <div className="mt-0.5 text-xs leading-snug text-ink-faint">{note}</div>}
    </div>
  );
}

/** The season in a few numbers: average and best/worst week, points left on the bench, transfers
 * and hits, and (for the app's own team, the only one whose weekly picks are kept) how the armband went. */
export default function SeasonStats({
  history,
  captainWeeks,
  armband,
  payback,
}: {
  history: SeasonHistory;
  captainWeeks?: CaptainWeek[] | null;
  /** your armband vs the model's pick from your XI, and your XI vs the model's (owner only) */
  armband?: ArmbandVsModel | null;
  /** players in vs players out over the three weeks after each transfer (owner only) */
  payback?: TransferPayback | null;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const [room, setRoom] = useState(false);
  const roomButton = useRef<HTMLButtonElement>(null);
  const closeRoom = useCallback(() => {
    setRoom(false);
    roomButton.current?.focus({ preventScroll: true });
  }, []);
  const won = useMemo(() => trophiesFrom(history, captainWeeks), [history, captainWeeks]);
  const s = seasonSummary(history.gameweeks, captainWeeks);
  if (!s) return null;
  const c = s.captain;
  const weeks = captainWeeks ?? [];
  const modelWeek = new Map((armband?.weeks ?? []).map((w) => [w.gameweek, w]));

  return (
    <div className="panel rise p-4" data-testid="season-stats">
      <div className="flex items-center justify-between gap-2">
        <h2 className="card-title">Your season</h2>
        {/* as tall as a thumb needs, without making the card taller */}
        <button
          ref={roomButton}
          type="button"
          onClick={() => setRoom(true)}
          className="-my-3 inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[var(--accent)]"
        >
          <span aria-hidden>🏆</span> Trophy room
        </button>
      </div>
      {room && <TrophyRoom trophies={won} onClose={closeRoom} />}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Tile
          testId="season-average"
          label="Average"
          value={`${s.average} pts`}
          note={[
            s.vsAverage
              ? `${s.vsAverage.perGw >= 0 ? "+" : "−"}${Math.abs(s.vsAverage.perGw)} a week vs the average, above it ${s.vsAverage.above} of ${s.vsAverage.weeks}`
              : null,
            s.vsTop1k
              ? `${s.vsTop1k.perGw >= 0 ? "+" : "−"}${Math.abs(s.vsTop1k.perGw)} vs the top 1k over ${s.vsTop1k.weeks} GW`
              : null,
            s.best && s.worst ? `best GW${s.best.gameweek} ${s.best.points} · worst GW${s.worst.gameweek} ${s.worst.points}` : null,
          ]
            .filter(Boolean)
            .join(" · ") || undefined}
        />
        <Tile testId="season-bench" label="On the bench" value={`${s.benchPoints} pts`} note={`over ${s.weeks} GW`} />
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

      {payback && (
        <p className="mt-3 text-xs text-ink-soft" data-testid="transfer-payback">
          {(() => {
            const n = Math.abs(payback.net);
            const open = payback.rows.filter((r) => r.weeks < WINDOW);
            const openNet = open.reduce((t, r) => t + r.net, 0);
            const sign = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "±");
            return (
              <>
                Players you bought {payback.net >= 0 ? "outscored" : "trailed"} the ones you sold by{" "}
                <span
                  className="whitespace-nowrap font-mono font-semibold"
                  style={{ color: payback.net > 0 ? "var(--up)" : payback.net < 0 ? "var(--down)" : undefined }}
                >
                  {n} pts
                </span>{" "}
                over their first {WINDOW} weeks{payback.hits > 0 ? `, after ${payback.hits} pts of hits` : ""} ({payback.better} of{" "}
                {payback.rows.length} weeks of moves ahead)
                {open.length > 0 && (
                  <>
                    {" "}· GW{open.map((r) => r.gameweek).join(", GW")} still counting ({sign(openNet)}
                    {Math.abs(openNet)} so far)
                  </>
                )}
.
              </>
            );
          })()}
        </p>
      )}
      {armband?.lineup && (
        <p className="mt-3 text-xs text-ink-soft" data-testid="lineup-vs-model">
          {(() => {
            const l = armband.lineup!;
            const n = l.weeks.length;
            return (
              <>
                Your starting XI {l.net >= 0 ? "outscored" : "trailed"} the model&rsquo;s pick from the same 15 by{" "}
                <span
                  className="whitespace-nowrap font-mono font-semibold"
                  style={{ color: l.net > 0 ? "var(--up)" : l.net < 0 ? "var(--down)" : undefined }}
                >
                  {Math.abs(l.net)} pts
                </span>{" "}
                over {n} {n === 1 ? "week" : "weeks"}, armband left out
                {l.differed > 0 ? ` (you started someone else in ${l.differed}: ${l.wonDiffs} better, ${l.lostDiffs} worse)` : ""}.
              </>
            );
          })()}
        </p>
      )}
      {payback && (
        <Note label="How transfers are counted">
          Raw points, starting or not, each move on its own; not points banked. Wildcard and Free Hit weeks left out.
        </Note>
      )}

      {c && weeks.length > 0 && (
        <details className="group mt-3 border-t border-line" data-testid="season-captains">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-1.5"><FoldArrow /><span className="eyebrow">Captain each GW</span></span>
            <span className="text-xs text-ink-soft">
              top scorer {c.bestPicked} of {c.weeks}
            </span>
          </summary>
          <div className="flex items-baseline justify-end gap-2">
            <span className="flex items-center gap-3 text-xs text-ink-faint">
              <span><span className="inline-block h-0.5 w-3 rounded-full bg-[var(--accent)] align-middle" /> yours</span>
              <span><span className="inline-block w-3 border-t border-dashed border-[var(--ink-soft)] align-middle" /> best in XI</span>
            </span>
          </div>
          {armband && (
            <p className="mt-1.5 text-xs text-ink-soft" data-testid="armband-vs-model">
              Vs the model&rsquo;s captain pick from your XI (forecast frozen 1–2 days before each deadline): agreed{" "}
              <span className="font-mono text-ink">
                {armband.agreed} of {armband.weeks.length}
              </span>
              {armband.differed > 0 && (
                <>
                  {" "}· your own call {armband.differed} {armband.differed === 1 ? "week" : "weeks"}{" "}
                  ({armband.wonDiffs} better, {armband.lostDiffs} worse):{" "}
                  <span
                    className="font-mono font-semibold"
                    style={{ color: armband.net > 0 ? "var(--up)" : armband.net < 0 ? "var(--down)" : undefined }}
                  >
                    {armband.net > 0 ? "+" : armband.net < 0 ? "−" : "±"}
                    {Math.abs(armband.net)} pts
                  </span>{" "}
                  so far vs following it
                </>
              )}
            </p>
          )}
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
                {(() => {
                  const m = modelWeek.get(w.gameweek);
                  return m && !m.agreed && m.model ? (
                    <span
                      className="min-w-0 max-w-[40%] truncate font-mono text-ink-soft"
                      data-testid={`armband-model-gw${w.gameweek}`}
                      aria-label={`model's pick ${m.model.name}, ${m.model.points} points`}
                    >
                      model {m.model.name} {m.model.points}
                    </span>
                  ) : null;
                })()}
                <span className={`truncate ${w.captainPoints >= w.bestPoints ? "text-[var(--accent)]" : "text-ink-faint"}`}>
                  {w.captainPoints >= w.bestPoints ? "top scorer" : `best ${w.best} ${w.bestPoints}`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
