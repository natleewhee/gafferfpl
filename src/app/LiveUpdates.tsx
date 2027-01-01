"use client";

import { useState } from "react";
import { commentate } from "@/lib/commentary";
import type { TrackerRow } from "@/lib/liveBlend";
import { sgKickoff } from "@/lib/liveLabels";
import type { FeedItem } from "./useLiveFx";

/* Two small glance-aids on the Live pitch: what's still to come for the eleven
 * that count (in Singapore time, so a late-night kickoff is obvious; rendered
 * inside LiveTracker's one "still to play" card), and a short log of what just happened, since the floating +N on a
 * token fades after a couple of seconds. */

const names = (rows: TrackerRow[]) => rows.map((r) => r.webName).join(", ");

/** The "still to come" lines (playing now, kickoffs in SGT, bonus due) for the
 * eleven that count, or null when there is nothing to say. They sit inside the
 * Live tab's single "still to play" card, under its count line. */
export function NextUpLines({ rows }: { rows: TrackerRow[] }) {
  const playing = rows.filter((r) => r.status === "playing");
  const byKickoff = new Map<string, TrackerRow[]>();
  for (const r of rows.filter((r) => r.status === "notStarted")) {
    const key = r.kickoffTime ?? "";
    byKickoff.set(key, [...(byKickoff.get(key) ?? []), r]);
  }
  const groups = [...byKickoff.entries()].sort(([a], [b]) => (a || "~").localeCompare(b || "~"));
  const bonus = rows.filter((r) => r.bonusPending);
  if (!playing.length && !groups.length && !bonus.length) return null;

  return (
    <div className="space-y-1 text-xs leading-snug" data-testid="next-up">
      {playing.length > 0 && (
        <p>
          <span className="font-semibold text-[var(--accent)]">Playing now</span>
          <span className="text-ink-soft"> · {playing.map((r) => `${r.webName} ${r.minutes}'`).join(", ")}</span>
        </p>
      )}
      {groups.map(([iso, list]) => (
        <p key={iso || "tbc"}>
          <span className="font-mono font-semibold text-ink">{iso ? sgKickoff(iso) : "Time tbc"}</span>
          <span className="text-ink-soft">
            {" "}
            · {names(list)}
            {list.length > 1 ? ` (${list.length})` : ""}
          </span>
        </p>
      ))}
      {bonus.length > 0 && (
        <p>
          <span className="font-semibold text-[var(--warn)]">Bonus due</span>
          <span className="text-ink-soft">
            {" "}
            · {names(bonus)} (1–3 pts can still be added once FPL confirms the match)
          </span>
        </p>
      )}
    </div>
  );
}

function FeedLine({ f }: { f: FeedItem }) {
  return (
    <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2 text-xs leading-snug">
      <span className="min-w-0">
        <span className="text-ink">{commentate(f.name, f.what, 0, f.key)}</span>
        {f.minutes > 0 && <span className="font-mono text-ink-faint"> · {f.minutes}&prime;</span>}
      </span>
      {f.delta !== 0 && (
        <span className={`shrink-0 font-mono text-xs font-bold ${f.delta > 0 ? "text-[var(--up)]" : "text-[var(--down)]"}`}>
          {f.delta > 0 ? "+" : "\u2212"}
          {Math.abs(f.delta).toFixed(0)}
        </span>
      )}
    </span>
  );
}

/** The newest event, with the earlier ones a tap away: eight lines here pushed the pitch down the
 * screen as a match went on. */
export function LiveFeed({ feed }: { feed: FeedItem[] }) {
  const [open, setOpen] = useState(false);
  if (!feed.length) return null;
  const [latest, ...earlier] = feed;
  return (
    <div className="mb-2 rounded-xl border border-line px-3 py-1.5" data-testid="live-feed">
      <h3 className="sr-only">What just happened</h3>
      <div className="flex min-h-8 items-center gap-3">
        <div className="flex min-w-0 flex-1" aria-live="polite" data-testid="live-feed-latest">
          <FeedLine f={latest} />
        </div>
        {earlier.length > 0 && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="hit-44 relative inline-flex h-8 shrink-0 items-center text-xs font-medium text-ink-soft hover:text-ink"
          >
            {earlier.length} earlier <span aria-hidden className="ml-1">{open ? "\u25B4" : "\u25BE"}</span>
          </button>
        )}
      </div>
      {open && earlier.length > 0 && (
        <ul className="space-y-1 border-t border-line py-1.5">
          {earlier.map((f) => (
            <li key={f.key} className="flex">
              <FeedLine f={f} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
