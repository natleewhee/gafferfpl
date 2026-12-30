"use client";

import { useMemo } from "react";
import type { EoGroupId } from "@/lib/eoTypes";
import {
  edgesAndThreats,
  groupLiveAverage,
  myLivePoints,
  myMultipliers,
  playerImportances,
  type PlayerImportance,
} from "@/lib/importance";
import type { LivePayload, TrackerView } from "@/lib/liveBlend";
import FormSparkline from "./FormSparkline";
import ImpactFeed from "./ImpactFeed";
import type { VsFieldGroup } from "./useVsFieldGroup";
import {
  GROUP_LABEL,
  GROUP_ORDER,
  nameMap,
  playsText,
  groupNoun,
  signedPct,
  vsDelta,
  vsLine,
} from "@/lib/vsField";

/* "Vs the field" on the Live tab: how your gameweek compares with the top 1k and everyone, and which
 * players put you ahead of them (edges) or behind (threats). The numbers come from importance.ts;
 * the words from vsField.ts. Shows nothing when the live payload carries no comparison groups. */

const SHOWN = 3; // edges and threats listed before "Show all"
const ALL_CAP = 15;

export default function VsFieldCard({
  payload,
  prev,
  view,
  now,
  vs,
  form = [],
}: {
  payload: LivePayload;
  prev: LivePayload | null;
  view: TrackerView;
  now: number;
  vs: VsFieldGroup;
  /** the manager's last finished gameweeks' points, for the sparkline beside the headline */
  form?: { gameweek: number; points: number }[];
}) {
  const { league, groups, chosen, group, remember } = vs;

  const mult = useMemo(() => myMultipliers(view, payload.picks.chip), [view, payload.picks.chip]);
  const names = useMemo(() => nameMap(payload, group), [payload, group]);

  // Nothing to compare with at all (the payload has no groups): the card stays out of the way.
  if (!payload.eoGroups?.top1k && !payload.eoGroups?.overall) return null;
  if (chosen == null) return null;

  const me = myLivePoints(mult, payload.liveByElement) - view.hit;
  const averages = groups.map((g) => ({ label: g.label, average: groupLiveAverage(g.eo, payload.liveByElement, g.avgHit ?? 0) }));
  const { edges, threats } = edgesAndThreats(playerImportances(mult, group?.eo ?? {}).filter((p) => names[p.id] != null));
  // the chosen group's own average, by position: matching by label would pick Top 1k for a league named "Top 1k"
  const chosenAverage = group ? averages[groups.indexOf(group)]?.average ?? null : null;
  const delta = group && chosenAverage != null ? vsDelta(me, chosenAverage, group.id, group.label) : null;
  const moreEdges = edges.slice(SHOWN, ALL_CAP);
  const moreThreats = threats.slice(SHOWN, ALL_CAP);

  const pick = (id: EoGroupId) => {
    remember(id);
    if (id !== "league") return league.closePicker();
    // League: open the list when there is no league yet, or when it is already showing (to change it)
    if (league.leagueId == null || (chosen === "league" && !league.picking)) league.openPicker();
  };
  const leagueName = group?.id === "league" ? group.label : league.leagues?.find((l) => l.leagueId === league.leagueId)?.leagueName ?? null;
  const leagueWaiting = chosen === "league" && !group && !league.picking;

  const edgeLine = (p: PlayerImportance) => (
    <li key={p.id} className="flex min-h-6 items-baseline gap-1.5 text-xs text-ink-soft" data-testid="vs-edge">
      <span className="w-12 shrink-0 font-mono font-semibold text-[var(--up)]">{signedPct(p.importance)}</span>
      <span className="flex min-w-0 text-ink">
        <span className="truncate">{names[p.id]}</span>
        {/* outside the truncated name, so a long name never clips the armband */}
        {p.mult >= 2 && (
          <span className="shrink-0">
            <span aria-hidden>&nbsp;©</span>
            <span className="sr-only">, captain</span>
          </span>
        )}
      </span>
    </li>
  );
  const threatLine = (p: PlayerImportance) => {
    const when = playsText(payload, p.id, now);
    return (
      <li key={p.id} className="flex min-h-6 items-baseline gap-1.5 text-xs text-ink-soft" data-testid="vs-threat">
        <span className="w-12 shrink-0 font-mono font-semibold text-[var(--down)]">{signedPct(p.importance)}</span>
        <span className="min-w-0">
          <span className="block truncate text-ink">{names[p.id]}</span>
          {/* the kickoff sits under the name so two columns fit at 360 px; the dot stays for screen readers */}
          {when && (
            <span className="block truncate text-ink-faint">
              <span className="sr-only"> · </span>
              {when}
            </span>
          )}
        </span>
      </li>
    );
  };

  return (
    <section aria-labelledby="vs-field-h" data-testid="vs-field" data-section className="space-y-3 rounded-xl border border-line p-3">
      <h3 id="vs-field-h" className="eyebrow">
        Vs the field
      </h3>

      <div role="group" aria-label="Compare with" className="segment w-full" data-testid="vs-switch">
        {GROUP_ORDER.filter((id) => id === "league" || payload.eoGroups?.[id]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === chosen}
            data-active={id === chosen}
            onClick={() => pick(id)}
            className="min-w-0 flex-1"
          >
            {GROUP_LABEL[id]}
            {id === "league" && <span aria-hidden> &#9662;</span>}
          </button>
        ))}
      </div>

      {league.picking && (
        <div role="group" aria-label="Choose a league" data-testid="vs-league-picker" className="space-y-1">
          {league.phase === "listing" && (
            <p role="status" className="text-xs text-ink-faint">
              Finding your leagues&hellip;
            </p>
          )}
          {league.leagues?.length === 0 && <p className="text-xs text-ink-faint">You are not in a private classic league yet.</p>}
          {league.leagues?.map((l) => (
            <button
              key={l.leagueId}
              type="button"
              aria-pressed={l.leagueId === league.leagueId}
              onClick={() => {
                remember("league");
                league.choose(l.leagueId);
              }}
              className={`flex min-h-11 w-full items-center rounded-lg border px-3 text-left text-xs font-medium ${l.leagueId === league.leagueId ? "border-[var(--accent)] text-ink" : "border-line text-ink-soft"}`}
            >
              <span className="truncate">{l.leagueName}</span>
            </button>
          ))}
        </div>
      )}

      {league.error && chosen === "league" && (
        <div role="alert" data-testid="vs-league-error" className="flex items-center justify-between gap-3">
          <p className="text-xs text-[var(--warn)]">{league.error}</p>
          <button
            type="button"
            onClick={league.retry}
            className="inline-flex h-11 shrink-0 items-center rounded-full border border-line px-3 text-xs text-ink-soft hover:border-border-strong"
          >
            Retry
          </button>
        </div>
      )}
      {leagueWaiting && !league.error && (
        <p role="status" data-testid="vs-league-loading" className="text-xs text-ink-faint">
          {leagueName ? `Reading ${leagueName}\u2019s picks\u2026` : "Reading your league\u2019s picks\u2026"}
        </p>
      )}
      {chosen === "league" && !group && league.leagueId == null && !league.picking && !league.error && (
        <p className="text-xs text-ink-faint">Pick a league to compare with.</p>
      )}

      {delta && (
        <div className="flex items-end gap-3">
          {/* scoreboard figure (Data desk step 2): mono, with the manager's recent form beside it */}
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2" data-testid="vs-delta">
            <span
              className={`font-mono text-3xl font-bold leading-none tracking-tight tabular-nums ${delta.sign > 0 ? "text-[var(--up)]" : delta.sign < 0 ? "text-[var(--down)]" : "text-ink"}`}
            >
              {delta.value}
            </span>
            <span className="text-xs text-ink-soft">{delta.text}</span>
          </p>
          <FormSparkline series={form} caption={`your last ${form.length} GW`} />
        </div>
      )}
      <p className="font-mono text-xs font-semibold text-ink-soft" data-testid="vs-line">
        {vsLine(me, averages)}
      </p>
      {group?.proxy && (
        <p className="text-xs text-ink-faint" data-testid="vs-proxy-note">
          {group.label}: ownership, not EO. It counts benched players and ignores captains.
        </p>
      )}

      {group && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <h4 className="text-xs font-medium text-ink-faint">Ahead on</h4>
              {edges.length > 0 ? (
                <ul className="mt-1 space-y-0.5">{edges.slice(0, SHOWN).map(edgeLine)}</ul>
              ) : (
                <p className="mt-1 text-xs text-ink-faint">Nothing yet.</p>
              )}
            </div>
            <div>
              <h4 className="text-xs font-medium text-ink-faint">Exposed to</h4>
              {threats.length > 0 ? (
                <ul className="mt-1 space-y-0.5">{threats.slice(0, SHOWN).map(threatLine)}</ul>
              ) : (
                <p className="mt-1 text-xs text-ink-faint">Nothing yet.</p>
              )}
            </div>
          </div>

          <div className="-mb-1">
          {(moreEdges.length > 0 || moreThreats.length > 0) && (
            <details className="border-t border-line text-xs text-ink-faint" data-testid="vs-all">
              <summary className="flex min-h-11 cursor-pointer items-center font-medium text-ink-soft hover:text-ink">Show all <span aria-hidden className="ml-1">&#9662;</span></summary>
              <div className="space-y-3 pb-1">
                {moreEdges.length > 0 && <ul className="space-y-0.5">{moreEdges.map(edgeLine)}</ul>}
                {moreThreats.length > 0 && <ul className="space-y-0.5">{moreThreats.map(threatLine)}</ul>}
                <p data-testid="vs-legend" className="leading-snug">
                  The % is how much a player&rsquo;s points count for you, minus how much they count for {groupNoun(group.id, group.label)}{" "}
                  (their effective ownership). Above zero you gain on them when he scores; below zero you lose ground.
                </p>
              </div>
            </details>
          )}

          <ImpactFeed payload={payload} prev={prev} mult={mult} group={group} names={names} />
          </div>
        </>
      )}
    </section>
  );
}
