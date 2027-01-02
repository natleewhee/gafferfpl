"use client";

import type { TrackerRow } from "@/lib/liveBlend";
import { liveLegs } from "@/lib/liveBlend";
import { signed } from "@/lib/fieldEdge";
import OppStrip from "./OppStrip";
import { sgKickoff, statLabel, visibleBreakdown } from "@/lib/liveLabels";
import BottomSheet from "./BottomSheet";

export function statusText(row: TrackerRow): string {
  switch (row.status) {
    case "finished":
      return `Full time · ${row.minutes}'${row.bonusPending ? " · bonus not added yet" : ""}`;
    case "playing":
      return `Playing · ${row.minutes}'`;
    case "offPitch":
      return `Off the pitch · ${row.minutes}'`;
    case "didNotPlay":
      return "Did not play";
    case "notStarted":
      return `Kicks off ${sgKickoff(row.kickoffTime)} SGT`;
  }
}

/** A player's live points, line by line, from FPL's own scoring breakdown --
 * the detail the pitch token has no room for. */
export default function LivePlayerSheet({
  row,
  gameweek,
  onClose,
  peek = false,
}: {
  row: TrackerRow;
  gameweek: number;
  onClose: () => void;
  /** Open as a short card first (used with the 3D pitch). */
  peek?: boolean;
}) {
  const lines = visibleBreakdown(row.breakdown);
  const stillToCome = row.status === "notStarted" || row.status === "playing";

  return (
    <BottomSheet label={`${row.webName} live points`} onClose={onClose} peek={peek}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">
            {row.position} · GW{gameweek}
          </p>
          <h3 className="truncate text-lg font-semibold text-ink">{row.webName}</h3>
          {/* the same opponent blocks as the pitch tag (Nat's option A, 16 Dec), side by side in a double */}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-soft">
            {liveLegs(row).length > 0 && (
              <span className="flex gap-1 [&>span]:mt-0 [&>span]:w-auto [&>span]:flex-row">
                <OppStrip legs={liveLegs(row)} />
              </span>
            )}
            <span>{statusText(row)}</span>
          </div>
          {liveLegs(row).length > 1 && <p className="mt-0.5 text-xs text-ink-faint">Double gameweek: two matches</p>}
        </div>
        <div className="shrink-0 text-right">
          <div className="stat text-[var(--accent)] text-3xl leading-none">{row.pointsSoFar.toFixed(0)}</div>
          <div className="eyebrow mt-1">pts so far</div>
        </div>
      </div>

      {lines.length > 0 ? (
        <ul className="mt-4 divide-y divide-[var(--line)] text-sm">
          {lines.map((b) => (
            <li key={b.identifier} className="flex items-center justify-between py-1.5">
              <span className="text-ink-soft">{statLabel(b.identifier)}</span>
              {b.identifier === "minutes" ? (
                <span className="font-mono tabular-nums text-ink">
                  {b.value}&prime;
                  {b.points !== 0 && (
                    <span className="text-[var(--accent)]">
                      {" "}
                      +{b.points}
                    </span>
                  )}
                </span>
              ) : (
                <span
                  className={`font-mono tabular-nums ${b.points < 0 ? "text-[var(--down)]" : "text-[var(--up)]"}`}
                >
                  {b.identifier !== "bonus" && b.value > 0 && (
                    <span className="mr-2 text-ink-soft">&times;{b.value}</span>
                  )}
                  {b.points > 0 ? "+" : ""}
                  {b.points}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-xs text-ink-faint">
          {row.status === "notStarted"
            ? "No points yet — the match hasn't kicked off."
            : "No scoring events yet."}
        </p>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-line pt-3 text-xs">
        {row.isArmband && (
          <>
            <dt className="text-ink-faint">Captain</dt>
            <dd className="text-right text-ink">points doubled (×2)</dd>
          </>
        )}
        {row.subbedIn && (
          <>
            <dt className="text-ink-faint">Substitution</dt>
            <dd className="text-right text-[var(--accent)]">auto-subbed in</dd>
          </>
        )}
        {row.subbedOut && (
          <>
            <dt className="text-ink-faint">Substitution</dt>
            <dd className="text-right text-[var(--danger)]">auto-subbed out (did not play)</dd>
          </>
        )}
        {stillToCome && (
          <>
            <dt className="text-ink-faint">Still to come</dt>
            <dd className="text-right font-mono text-[var(--accent)]">{signed(row.remainingXp)} xP
              {/* the points shown already hold a clean sheet or bonus that can still be lost */}
              {row.remainingXp < 0 && <span className="block font-sans text-xs text-ink-faint">clean sheet or bonus could go</span>}
            </dd>
          </>
        )}
        {row.noBakedXp && (
          <>
            <dt className="text-ink-faint">Projection</dt>
            <dd className="text-right text-ink-faint">no xP in the latest snapshot</dd>
          </>
        )}
      </dl>
    </BottomSheet>
  );
}
