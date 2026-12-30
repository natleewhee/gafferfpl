"use client";

import { goToSection, scrollToSection } from "@/lib/sectionNav";
import { chipPlan, chipPlanText, rebuildsSquad } from "@/lib/chipPlan";
import { useEffect, useState } from "react";
import type { Forecast } from "@/lib/snapshots";
import type { PendingSwap } from "@/lib/squadView";
import { availabilityFlag, hasRiskData, risksForGameweek } from "@/lib/availability";
import { countdown } from "@/lib/time";
import { bestTransfer, captainPick, windowText } from "@/lib/weekDigest";
import { priceSignal } from "@/lib/priceWatch";
import { chipChecklist } from "@/lib/chips";
import { signed, type FieldNext } from "@/lib/fieldEdge";
import { modelEdge } from "./NextVsField";
import { returnChance } from "@/lib/returnChance";
import { lineupFor, resolveSwaps } from "@/lib/squadView";
import { BENCH_TOP, sellFirst as sellFirstRuns } from "@/lib/sellFirst";

/* "GW17 at a glance": the Next half's three answers above the pitch, each a tap from its section.
 * Nat (11 Dec) skipped the pitch and decisions as "too long to scroll to"; at 360px the decisions
 * started ~1,100px down. The pitch stays first below this card, as he chose. */

// the sections below (and, for the transfer and chips, on the Scenarios tab), clear of the sticky bars
const jumpTo = scrollToSection;

function Row({
  label,
  tone,
  onClick,
  testId,
  goesTo,
  otherTab,
  children,
}: {
  label: string;
  tone: "ok" | "warn" | "info";
  onClick: () => void;
  testId: string;
  /** said to screen readers after the row: where the tap goes */
  goesTo: string;
  /** the tap opens another tab: an arrow across, not down */
  otherTab?: boolean;
  children: React.ReactNode;
}) {
  const dot = tone === "ok" ? "var(--accent)" : tone === "warn" ? "var(--warn)" : "var(--ink-soft)";
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        data-testid={testId}
        className="flex min-h-11 w-full items-start gap-2 rounded-lg px-1 py-1.5 text-left hover:bg-white/[0.03]"
      >
        <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} aria-hidden />
        <span className="w-[4.6rem] shrink-0 text-xs font-medium text-ink-soft">{label}</span>
        <span className="min-w-0 flex-1 text-xs text-ink">{children}</span>
        <span className="sr-only">, go to {goesTo}</span>
        <span className="shrink-0 text-xs text-ink-faint" aria-hidden>
          {otherTab ? "→" : "↓"}
        </span>
      </button>
    </li>
  );
}

export default function NextDigest({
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
  fieldNext?: FieldNext | null;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const deadline = forecast.deadlineTime;
  // like the decisions card: after the deadline these answers are about a week already locked
  if (!deadline || Date.parse(deadline) <= nowMs) return null;

  const cap = captainPick(forecast, liveSquad, pending, pool);
  const move = bestTransfer(forecast);
  // the captain's chance of a goal or assist (the shortlist's figure), once the player list has his components
  const capPool = cap.id != null ? (pool ?? forecast.pool ?? []).find((p) => p.id === cap.id) : undefined;
  const capReturn = returnChance(capPool?.elementType, capPool?.components);
  // the fixture ticker's sell-first list, built the same way (swaps and lineup included)
  const resolved = resolveSwaps(forecast, liveSquad, pending, pool);
  const sell = sellFirstRuns(forecast, resolved.swaps, lineupFor(forecast, resolved), pool);

  const xi = new Set(forecast.squad.startingXi);
  const flagged = forecast.squad.players
    .filter((p) => xi.has(p.id))
    .map((p) => ({ name: p.webName, flag: availabilityFlag(p.availability) }))
    .filter((d) => d.flag != null);
  // FPL's i/s/u/n are out, not doubts (the checklist's red), so they're named apart
  const out = flagged.filter((d) => d.flag!.color === "var(--danger)").map((d) => d.name);
  const doubts = flagged.filter((d) => d.flag!.color !== "var(--danger)").map((d) => d.name);
  // FPL's risk data may be missing from a build, or cover only some players: say so, never "none"
  const riskKnown = hasRiskData(forecast.squad.players);
  const riskCovered = forecast.squad.players.filter((p) => Array.isArray(p.availability?.risks)).length;
  const riskComplete = riskKnown && riskCovered === forecast.squad.players.length;
  const banRisk = forecast.squad.players
    .filter((p) => risksForGameweek(p.availability, forecast.targetGameweek).some((r) => r.kind === "suspension_risk"))
    .map((p) => p.webName);
  const loanRisk = forecast.squad.players
    .filter((p) => risksForGameweek(p.availability, forecast.targetGameweek).some((r) => r.kind === "loan_ineligible"))
    .map((p) => p.webName);
  const watch = [
    out.length ? `${out.join(", ")} ${out.length === 1 ? "is" : "are"} out` : null,
    doubts.length ? `${doubts.join(", ")} ${doubts.length === 1 ? "is a doubt" : "are doubts"}` : null,
    banRisk.length ? `${banRisk.join(", ")}: one yellow from a ban` : null,
    loanRisk.length ? `${loanRisk.join(", ")}: can't face their parent club` : null,
  ].filter((x): x is string => x != null);

  // FPL's price signal on the move's players: sell a faller first, buy a riser first (as on Scenarios)
  // only real signals, so a squad copy without price data never hides the pool's (as on Scenarios)
  const watchOf = new Map(
    [...(forecast.pool ?? []), ...forecast.squad.players].filter((p) => p.priceWatch != null).map((p) => [p.id, p.priceWatch]),
  );
  const pricey = (ids: number[], names: string[], want: "rise" | "fall") =>
    names.filter((_, i) => priceSignal(watchOf.get(ids[i])) === want);
  const sellFirst = move.kind === "move" ? pricey(move.outIds, move.out, "fall") : [];
  const buyFirst = move.kind === "move" ? pricey(move.inIds, move.in, "rise") : [];
  // chips: only when one runs out within three deadlines (the decisions card's amber), else it's noise here
  const chips = chipChecklist(forecast.chips, forecast.targetGameweek);
  const chipWeeks = chipPlan({ ...forecast, squadPlayers: forecast.squad.players });
  // a chip the plan puts on THIS deadline leads its row, so the card never says "make this transfer"
  // and "Free Hit this week" (or Wildcard) in two places without tying them together
  const rebuildNow = chipWeeks.find((a) => rebuildsSquad(a.chip) && a.gameweek === forecast.targetGameweek);
  const tcNow = chipWeeks.find((a) => a.chip === "3xc" && a.gameweek === forecast.targetGameweek);

  // against the Top 1k (the card below the pitch has the detail)
  const vs = fieldNext && fieldNext.gw === forecast.targetGameweek ? modelEdge(forecast, fieldNext).base : null;

  const hoursLeft = (Date.parse(deadline) - nowMs) / 3_600_000;
  const chipTone = hoursLeft < 3 ? "var(--danger)" : hoursLeft < 24 ? "var(--warn)" : "var(--ink-faint)";

  return (
    <section className="panel rise p-3" aria-labelledby="next-digest-title" data-testid="next-digest">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 id="next-digest-title" className="font-mono text-[13px] font-bold tracking-[0.12em] text-ink">
          GW{forecast.targetGameweek} AT A GLANCE
        </h2>
        <span className="chip" style={{ color: chipTone, borderColor: chipTone }}>
          {countdown(deadline, nowMs)}
        </span>
      </div>
      <ul className="divide-y divide-[var(--line)]">
        <Row
          label="Captain"
          tone={!cap.name || cap.capMoved || cap.edge?.label === "coin-flip" ? "warn" : "ok"}
          onClick={() => jumpTo("[data-testid='captain-shortlist']", "[data-testid='decisions']")}
          testId="digest-captain"
          goesTo="the captain shortlist"
        >
          {cap.name ? (
            <>
              <span className="font-semibold">{cap.name}</span>
              {capReturn && (
                <span className="text-ink-soft" data-testid="digest-captain-return">
                  {" "}
                  · {Math.round(capReturn.atLeastOne * 100)}% goal or assist
                </span>
              )}
              {cap.viceName && <span className="text-ink-soft"> · vice {cap.viceName}</span>}
              {cap.edge && (
                <span className="text-ink-soft">
                  {" "}
                  · {cap.edge.label} +{cap.edge.points.toFixed(1)}
                </span>
              )}
              {cap.capMoved && <span className="text-[var(--warn)]"> · moved for your transfers</span>}
              {tcNow && (
                <span className="block" data-testid="digest-tc-now">
                  <span className="font-semibold text-[var(--up)]">Triple Captain this week</span>
                  {/* the plan's gain is for the forecast's own captain, named so a captain moved
                      by your saved transfers isn't credited with it */}
                  <span className="text-ink-soft">
                    {" "}
                    · +{tcNow.gain.toFixed(1)}
                    {tcNow.note ? ` (${tcNow.note})` : ""}
                  </span>
                </span>
              )}
            </>
          ) : (
            "No captain picked yet"
          )}
        </Row>
        <Row
          label="Transfer"
          tone={rebuildNow ? "ok" : "info"}
          onClick={() => goToSection("scenarios", ["[data-testid='scenarios-top']"], { tab: "squad", selectors: ["[data-testid='decisions']"] })}
          testId="digest-transfer"
          goesTo="the transfer scenarios"
          otherTab
        >
          {rebuildNow && (
            <span className="block" data-testid="digest-fh-now">
              <span className="font-semibold text-[var(--up)]">{rebuildNow.label} this week</span>
              <span className="text-ink-soft">
                {" "}
                · +{rebuildNow.gain.toFixed(1)} {rebuildNow.note ?? "over your best free-transfer plan"}. Otherwise:
              </span>
            </span>
          )}
          {move.kind === "none" ? (
            "No transfer scenario yet"
          ) : move.kind === "roll" ? (
            <>Roll it: no swap beats keeping your team</>
          ) : (
            <>
              {move.out.join(", ")} → <span className="font-semibold">{move.in.join(", ")}</span>
              {move.gain != null ? (
                <span className="text-ink-soft">
                  {" "}
                  · <span className="font-mono">{move.gain >= 0 ? "+" : "−"}{Math.abs(move.gain).toFixed(1)}</span> pts vs rolling {windowText(move.gws)}
                </span>
              ) : (
                // rolling wasn't among the scenarios kept, so there is no gain to claim
                <span className="text-ink-soft">
                  {" "}
                  · <span className="font-mono">{move.projected.toFixed(1)}</span> projected {windowText(move.gws)}
                </span>
              )}
              {move.hit > 0 && <span className="text-[var(--warn)]"> · −{move.hit} hit</span>}
              {(sellFirst.length > 0 || buyFirst.length > 0) && (
                <span className="block text-[var(--accent)]" data-testid="digest-price">
                  <span className="sr-only">. </span>
                  {[
                    sellFirst.length ? `sell ${sellFirst.join(", ")} first: price may fall soon` : null,
                    buyFirst.length ? `buy ${buyFirst.join(", ")} first: price may rise soon` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </>
          )}
        </Row>
        {(chips.soonest || chipWeeks.length > 0) && (
          <Row
            label="Chips"
            tone="warn"
            onClick={() => goToSection("scenarios", ["[data-testid='chip-timing']", "[data-testid='chip-card']"], {
                tab: "squad",
                selectors: ["[data-testid='decisions']"],
              })}
            testId="digest-chips"
            goesTo="chip timing on Scenarios"
            otherTab
          >
            {chipWeeks.length > 0 ? chipPlanText(chipWeeks) : chips.soonest}
          </Row>
        )}
        {vs && (
          <Row
            label="Vs field"
            tone={vs.edge >= 0 ? "ok" : "warn"}
            onClick={() => jumpTo("[data-testid='next-vs-field']")}
            testId="digest-field"
            goesTo="this week against the Top 1k"
          >
            <span className="font-mono font-semibold">{signed(vs.edge)}</span> xP vs the Top 1k
            <span className="text-ink-soft"> · {Math.round(vs.pBeat * 100)}% to beat them</span>
            {vs.threats[0] && (
              <span className="text-ink-soft">
                {" "}
                · biggest threat {vs.threats[0].webName} (Top 1k EO {Math.round(vs.threats[0].eo)}%)
              </span>
            )}
          </Row>
        )}
        {sell.weak.length > 0 && (
          <Row
            label="Sell first"
            tone="info"
            onClick={() => jumpTo("[data-testid='fixture-ticker']")}
            testId="digest-sell"
            goesTo="the fixture ticker"
          >
            {sell.weak.slice(0, 2).map((w, i) => (
              <span key={w.id}>
                {i > 0 && " · "}
                <span className="font-semibold">{w.webName}</span>{" "}
                <span className="whitespace-nowrap font-mono text-ink-soft">
                  {w.gap < 0 ? "−" : "+"}
                  {Math.abs(w.gap).toFixed(1)}
                </span>
              </span>
            ))}
            <span className="text-ink-soft">
              {" "}
              vs the top {BENCH_TOP} at their position, next {sell.gameweeks.length} GW
            </span>
          </Row>
        )}
        <Row
          label="Watch"
          tone={watch.length ? "warn" : riskComplete ? "ok" : "info"}
          onClick={() => jumpTo("[data-testid='decisions']")}
          testId="digest-watch"
          goesTo="this week's decisions"
        >
          {watch.length
            ? watch.join(" · ")
            : !riskKnown
              ? "No doubts in your XI · FPL ban-risk data not in this build yet"
              : !riskComplete
                ? `No doubts in your XI · no ban risks among the ${riskCovered} of ${forecast.squad.players.length} players FPL covers`
                : "No doubts in your XI, no ban risks in your squad"}
        </Row>
      </ul>
    </section>
  );
}
