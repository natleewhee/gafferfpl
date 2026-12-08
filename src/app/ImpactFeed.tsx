"use client";

import { useEffect, useState } from "react";
import type { EoGroup } from "@/lib/eoTypes";
import type { Multipliers } from "@/lib/importance";
import type { LivePayload } from "@/lib/liveBlend";
import { readJson, writeJson } from "@/lib/storage";
import { advanceStore, parseStore, squadKeyOf, SWING_STORAGE_KEY, swingLines, totalsOf, type SwingStore } from "@/lib/swings";

/* "Swings": the last five scoring events, each priced against the chosen group. It works out the events
 * from one poll to the next and keeps them in local storage, so a reload does not empty it. Collapsed by
 * default. Nothing here moves, so there is nothing for prefers-reduced-motion to switch off. */

export default function ImpactFeed({
  payload,
  prev,
  mult,
  group,
  names,
}: {
  payload: LivePayload;
  prev: LivePayload | null;
  mult: Multipliers;
  group: EoGroup;
  names: Record<number, string>;
}) {
  const [store, setStore] = useState<SwingStore | null>(() => parseStore(readJson<unknown>(SWING_STORAGE_KEY, null)));
  const [seen, setSeen] = useState<string | null>(null);

  // A new poll: find what changed since the last one. Adjusting state while rendering (keyed on the poll's
  // timestamp) is React's way to derive state from props without an effect.
  if (seen !== payload.generatedAt) {
    setSeen(payload.generatedAt);
    const next = advanceStore(
      store,
      { gameweek: payload.gameweek, generatedAt: payload.generatedAt, live: payload.liveByElement },
      mult,
      prev && prev.gameweek === payload.gameweek ? totalsOf(prev.liveByElement) : null,
    );
    setStore(next);
  }

  useEffect(() => {
    if (store) writeJson(SWING_STORAGE_KEY, store);
  }, [store]);

  const lines = store && store.gw === payload.gameweek && store.squadKey === squadKeyOf(mult)
    ? swingLines({ events: store.events, eo: group.eo, groupLabel: group.label, names })
    : [];

  return (
    <details className="border-t border-line text-xs text-ink-faint" data-testid="vs-swings">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium text-ink-soft hover:text-ink">
        Swings <span aria-hidden className="ml-1">&#9662;</span>
      </summary>
      {lines.length > 0 ? (
        <ul className="space-y-1 pb-1">
          {lines.map((l) => (
            <li key={l.key} data-testid="vs-swing" className="text-xs leading-snug text-ink-soft">
              {l.text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="pb-2 text-xs text-ink-faint">Goals, assists, cards and bonus that move you against {group.label} will appear here as they happen.</p>
      )}
    </details>
  );
}
