"use client";

import { useMemo, useState } from "react";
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
import ImpactFeed from "./ImpactFeed";
import { readItem, writeItem } from "@/lib/storage";
import {
  availableGroups,
  chooseGroup,
  GROUP_LABEL,
  GROUP_STORAGE_KEY,
  nameMap,
  playsText,
  signedPct,
  vsLine,
} from "@/lib/vsField";

/* "Vs the field" on the Live tab: how your gameweek compares with the top 1k and everyone, and which
 * players put you ahead of them (edges) or behind (threats). The numbers come from importance.ts;
 * the words from vsField.ts. Shows nothing when the live payload carries no comparison groups. */

const SHOWN = 3; // edges and threats listed before "Show all"
const ALL_CAP = 15;

export default function VsFieldCard({ payload, prev, view, now }: { payload: LivePayload; prev: LivePayload | null; view: TrackerView; now: number }) {
  const groups = useMemo(() => availableGroups(payload.eoGroups), [payload.eoGroups]);
  const [saved, setSaved] = useState<string | null>(() => readItem(GROUP_STORAGE_KEY));
  const chosen: EoGroupId | null = chooseGroup(saved, groups.map((g) => g.id));
  const group = groups.find((g) => g.id === chosen) ?? null;

  const mult = useMemo(() => myMultipliers(view, payload.picks.chip), [view, payload.picks.chip]);
  const names = useMemo(() => nameMap(payload, group), [payload, group]);

  if (!group || chosen == null) return null;

  const me = myLivePoints(mult, payload.liveByElement) - view.hit;
  const averages = groups.map((g) => ({ label: g.label, average: groupLiveAverage(g.eo, payload.liveByElement, g.avgHit ?? 0) }));
  const { edges, threats } = edgesAndThreats(playerImportances(mult, group.eo).filter((p) => names[p.id] != null));
  const moreEdges = edges.slice(SHOWN, ALL_CAP);
  const moreThreats = threats.slice(SHOWN, ALL_CAP);

  const pick = (id: EoGroupId) => {
    setSaved(id);
    writeItem(GROUP_STORAGE_KEY, id);
  };

  const edgeLine = (p: PlayerImportance) => (
    <li key={p.id} className="flex min-h-6 items-baseline gap-2 text-xs text-ink-soft" data-testid="vs-edge">
      <span className="w-14 shrink-0 font-mono font-semibold text-[var(--accent)]">{signedPct(p.importance)}</span>
      <span className="min-w-0 truncate text-ink">
        {names[p.id]}
        {p.mult >= 2 && <span aria-label=", captain"> ©</span>}
      </span>
    </li>
  );
  const threatLine = (p: PlayerImportance) => {
    const when = playsText(payload, p.id, now);
    return (
      <li key={p.id} className="flex min-h-6 items-baseline gap-2 text-xs text-ink-soft" data-testid="vs-threat">
        <span className="w-14 shrink-0 font-mono font-semibold text-[var(--warn)]">{signedPct(p.importance)}</span>
        <span className="min-w-0 truncate">
          <span className="text-ink">{names[p.id]}</span>
          {when && <span> · {when}</span>}
        </span>
      </li>
    );
  };

  return (
    <section aria-labelledby="vs-field-h" data-testid="vs-field" className="space-y-3 rounded-xl border border-line p-3">
      <h3 id="vs-field-h" className="eyebrow">
        Vs the field
      </h3>

      {groups.length > 1 && (
        <div role="group" aria-label="Compare with" className="segment w-full" data-testid="vs-switch">
          {groups.map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={g.id === chosen}
              data-active={g.id === chosen}
              onClick={() => pick(g.id)}
              className="flex-1"
            >
              {GROUP_LABEL[g.id]}
            </button>
          ))}
        </div>
      )}

      <p className="font-mono text-xs font-semibold text-ink" data-testid="vs-line">
        {vsLine(me, averages)}
      </p>
      {group.proxy && (
        <p className="text-xs text-ink-faint" data-testid="vs-proxy-note">
          {group.label}: ownership, not EO. It counts benched players and ignores captains.
        </p>
      )}

      <div className="grid grid-cols-1 gap-3">
        <div>
          <h4 className="text-xs font-medium text-ink-faint">Where you are ahead</h4>
          {edges.length > 0 ? (
            <ul className="mt-1 space-y-0.5">{edges.slice(0, SHOWN).map(edgeLine)}</ul>
          ) : (
            <p className="mt-1 text-xs text-ink-faint">Nothing yet.</p>
          )}
        </div>
        <div>
          <h4 className="text-xs font-medium text-ink-faint">Where you are exposed</h4>
          {threats.length > 0 ? (
            <ul className="mt-1 space-y-0.5">{threats.slice(0, SHOWN).map(threatLine)}</ul>
          ) : (
            <p className="mt-1 text-xs text-ink-faint">Nothing yet.</p>
          )}
        </div>
      </div>

      {(moreEdges.length > 0 || moreThreats.length > 0) && (
        <details className="text-xs text-ink-faint" data-testid="vs-all">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-ink-soft hover:text-ink">Show all <span aria-hidden className="ml-1">&#9662;</span></summary>
          <div className="space-y-3 pb-1">
            {moreEdges.length > 0 && <ul className="space-y-0.5">{moreEdges.map(edgeLine)}</ul>}
            {moreThreats.length > 0 && <ul className="space-y-0.5">{moreThreats.map(threatLine)}</ul>}
          </div>
        </details>
      )}

      <ImpactFeed payload={payload} prev={prev} mult={mult} group={group} names={names} />
    </section>
  );
}
