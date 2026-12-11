import type { SeasonHistory } from "@/lib/snapshots";
import { compactRank } from "@/lib/rankChart";
import Delta from "./Delta";

/* The header's data bar (Data desk step 2, Nat 11 Dec): the gameweek, overall rank with its change
 * over the last finished week, and season points, on one mono line. Falls back to the plain
 * subtitle when there is no rank history yet (a new team, or week one). */
export default function HeaderTicker({
  gameweek,
  history,
  fallback,
}: {
  gameweek: number;
  history: SeasonHistory | null | undefined;
  fallback: string;
}) {
  const ranked = (history?.gameweeks ?? []).filter((g) => g.overallRank != null);
  const last = ranked[ranked.length - 1];
  if (!last) return <>{fallback}</>;
  const prev = ranked[ranked.length - 2];
  const gained = prev ? prev.overallRank! - last.overallRank! : 0;
  return (
    <span className="flex items-baseline gap-x-1.5 whitespace-nowrap font-mono text-xs tracking-normal" data-testid="header-ticker">
      {/* the week the rank and points are from, not the upcoming one */}
      <span className="text-ink-soft">GW{last.gameweek ?? gameweek}</span>
      <span aria-hidden="true">·</span>
      <span>
        <span className="text-ink">{compactRank(last.overallRank)}</span>
        {gained !== 0 && (
          <>
            {" "}
            <Delta value={gained} tight>
              {compactRank(Math.abs(gained))}
            </Delta>
            <span className="sr-only"> since GW{prev!.gameweek}</span>
          </>
        )}
      </span>
      {last.totalPoints != null && (
        <>
          <span aria-hidden="true">·</span>
          <span>
            <span className="text-ink">{last.totalPoints.toLocaleString("en-GB")}</span> pts
          </span>
        </>
      )}
    </span>
  );
}
