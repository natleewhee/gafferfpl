"use client";

import { FoldArrow } from "./Fold";
import { useState } from "react";
import type { Forecast } from "@/lib/snapshots";
import { buildCaptainShortlist } from "@/lib/captainShortlist";
import { captainReasons } from "@/lib/whyThisPick";
import { lineupFor, resolveSwaps, type PendingSwap } from "@/lib/squadView";
import { Fold } from "./Fold";
import { fieldEdge, type FieldNext } from "@/lib/fieldEdge";
import { returnChance } from "@/lib/returnChance";

/** The top three captain options for the target gameweek; replaces the old one-line Captain card. */
export default function CaptainShortlist({
  forecast,
  liveSquad,
  pending,
  pool,
  fieldNext,
}: {
  forecast: Forecast;
  liveSquad?: { id: number; position: string }[] | null;
  pending?: PendingSwap[];
  pool?: Forecast["pool"];
  /** the Top 1k field (#227): each candidate's chance to beat it with him as captain */
  fieldNext?: FieldNext | null;
}) {
  const [more, setMore] = useState(false);
  const resolved = resolveSwaps(forecast, liveSquad, pending, pool);
  const { swaps, appliedOut } = resolved;
  const lineup = lineupFor(forecast, resolved);
  const s = buildCaptainShortlist(forecast, swaps, appliedOut, 3, lineup);
  if (!s) return null;
  const poolById = new Map((pool ?? forecast.pool ?? []).map((p) => [p.id, p]));

  // Against the Top 1k: the same XI with each candidate as captain. Captaining the field's favourite
  // tracks it; a captain few of them have is a gamble, fewer expected points and a wider swing.
  const field = fieldNext && fieldNext.gw === s.gameweek ? fieldNext : null;
  const squadById = new Map(forecast.squad.players.map((p) => [p.id, p]));
  const xiIds = (lineup?.xi ?? forecast.squad.startingXi).map((slot) => swaps.get(slot)?.id ?? slot);
  const xpOf = (id: number) => poolById.get(id)?.perGameweek?.[0] ?? squadById.get(id)?.projectedPoints ?? null;
  const nameOf = (id: number) => poolById.get(id)?.webName ?? squadById.get(id)?.webName ?? `#${id}`;
  const capOf = new Map((field?.players ?? []).map((p) => [p.id, p.capPct ?? 0]));
  const vsField = (id: number) => (field ? fieldEdge(field, xiIds, id, xpOf, nameOf) : null);
  // Two rows by default; the model's pick is always one of them. The rest, and each row's
  // range / ownership / form, sit behind "More".
  const pickIdx = s.candidates.findIndex((c) => c.isModelPick);
  const shown = new Set<number>(pickIdx >= 2 ? [pickIdx, 0] : [0, 1]);
  const rows = s.candidates.filter((_, i) => more || shown.has(i));
  const hiddenCount = s.candidates.length - shown.size;
  return (
    <Fold
      testId="captain-fold"
      title="Captain options"
      summary={s.candidates.slice(0, 2).map((c) => `${c.webName} ${c.xp.toFixed(1)}`).join(" · ")}
    >
      <div className="flex flex-col gap-2">
      {forecast.overridesApplied > 0 && <span className="chip chip-warn self-start">{forecast.overridesApplied} manual</span>}
      <ol className="space-y-1.5" data-testid="captain-shortlist">
        {rows.map((c) => (
          <li
            key={c.id}
            data-player-id={c.id}
            data-pick={c.isModelPick ? "true" : undefined}
            className={`rounded-lg border px-2 py-1.5 ${c.isModelPick ? "border-[color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]" : "border-line"}`}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-[13px] font-bold text-ink">
                {c.webName} <span className="text-xs font-normal text-ink-faint">{c.team}</span>
              </span>
              <span className="shrink-0 text-xs text-ink-soft">
                <span className="stat text-[var(--accent)]">{c.xp.toFixed(1)}</span> xP
              </span>
            </div>
            {(() => {
              const p = poolById.get(c.id);
              const r = returnChance(p?.elementType, p?.components);
              return r ? (
                <p className="mt-0.5 text-xs text-ink-soft" data-testid="captain-return">
                  <span className="font-mono font-semibold text-ink">{Math.round(r.atLeastOne * 100)}%</span> chance of a goal
                  or assist · <span className="font-mono font-semibold text-ink">{Math.round(r.twoPlus * 100)}%</span> of two or
                  more combined
                </p>
              ) : null;
            })()}
            {(() => {
              const v = vsField(c.id);
              return v ? (
                <p className="mt-0.5 text-xs text-ink-soft" data-testid="captain-vs-field">
                  GW{field!.eoGw} Top 1k captain{" "}
                  <span className="font-mono">{(capOf.get(c.id) ?? 0) > 0 && (capOf.get(c.id) ?? 0) < 0.5 ? "<1" : Math.round(capOf.get(c.id) ?? 0)}%</span> ·{" "}
                  <span className="font-mono font-semibold text-ink">{Math.round(v.pBeat * 100)}%</span> to beat them with him as captain
                  {swaps.size > 0 && " (with your pending transfers)"}
                </p>
              ) : null;
            })()}
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-soft">
              {c.isModelPick && <span className="chip chip-accent">Model pick</span>}
              {c.isDouble && <span className="chip chip-warn">Double GW</span>}
              {more && (
                <>
              <span>
                range {c.floor != null && c.ceiling != null ? `${c.floor.toFixed(1)}–${c.ceiling.toFixed(1)}` : "—"}
              </span>
              <span>{c.ownedPct != null ? `${c.ownedPct.toFixed(1)}% owned overall` : "ownership —"}</span>
              <span>form {c.form != null ? c.form.toFixed(1) : "—"}</span>
                </>
              )}
            </div>
            {more && (() => {
              const why = captainReasons(poolById.get(c.id));
              return why.length > 0 ? (
                <ul className="mt-1 list-disc pl-5 text-xs leading-snug text-ink-soft" data-testid="captain-why">
                  {why.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : null;
            })()}
          </li>
        ))}
      </ol>
      {s.edge && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          <span className={s.edge.label === "clear edge" ? "chip chip-accent" : "chip"}>
            {s.edge.label} +{s.edge.points.toFixed(1)}
          </span>
          <span>over vice {s.edge.viceName}</span>
        </div>
      )}
      {s.secondNote && <p className="text-xs leading-snug text-ink-soft">{s.secondNote.text}</p>}
      <button
        type="button"
        aria-expanded={more}
        aria-controls={more ? "captain-more-details" : undefined}
        data-testid="captain-more"
        onClick={() => setMore((m) => !m)}
        className="inline-flex min-h-11 w-full items-center gap-1.5 rounded-lg border border-line px-3 text-left text-xs font-medium text-ink-soft hover:border-border-strong"
      >
        <FoldArrow open={more} />
        <span>{more ? "Less" : `More${hiddenCount > 0 ? `: ${hiddenCount} more pick${hiddenCount === 1 ? "" : "s"}, ` : ": "}why, range, ownership, form`}</span>
      </button>
      {more && (
        <p id="captain-more-details" className="text-xs leading-snug text-ink-faint">
          Ranked by expected points. The goal-or-assist chance comes from the model&rsquo;s expected goals and
          assists for the week (counted as random events, chance of playing included, which slightly flatters a
          rotation risk&rsquo;s chance of one and undersells his chance of two). Ownership is FPL&rsquo;s
          overall figure, not effective ownership.
          {field &&
            ` The Top 1k captaincy is GW${field.eoGw}'s; the chance to beat them uses the same rough spread as "Vs the Top 1k" on Scenarios: a comparison, not a forecast.`}
        </p>
      )}
      </div>
    </Fold>
  );
}
