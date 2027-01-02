"use client";

import { FoldArrow } from "./Fold";
import type { BenchCoverItem, TrackerRow } from "@/lib/liveBlend";

/** "If a starter doesn't play, who comes on?" for everyone whose match is yet
 * to start, from FPL's own autosub rules. Only shown when a place could go
 * unfilled: "everyone is covered" is nothing to act on or worry about. */
export default function BenchCover({ cover, rows }: { cover: BenchCoverItem[]; rows: TrackerRow[] }) {
  if (cover.length === 0) return null;
  const name = (id: number) => rows.find((r) => r.id === id)?.webName ?? `#${id}`;
  const gaps = cover.filter((c) => c.inId == null);
  const covered = cover.length - gaps.length;
  // each starter is checked on his own, so one sub can be listed against several of them; he can
  // still only come on once
  const timesListed = new Map<number, number>();
  for (const c of cover) if (c.inId != null) timesListed.set(c.inId, (timesListed.get(c.inId) ?? 0) + 1);
  const shared = [...timesListed].filter(([, n]) => n > 1).map(([id]) => id);
  // pairs that really can't both be replaced, from replaying them together (benchCover)
  const clashes = cover.flatMap((c) => c.clashesWith.filter((o) => o > c.outId).map((o) => [c.outId, o] as const));

  if (gaps.length === 0 && clashes.length === 0) return null;

  return (
    <details className="mt-3 rounded-xl border border-line px-3 py-2 text-xs" data-testid="bench-cover">
      <summary className="-mx-3 -my-2 min-h-11 cursor-pointer list-none px-3 py-3 [&::-webkit-details-marker]:hidden">
        <FoldArrow /> <span className="eyebrow">Bench cover</span>
        <span className="ml-2 text-ink-soft">
          {gaps.length === 0
            ? `each of ${cover.length} starters still to play is covered, but not all at once`
            : `${covered} of ${cover.length} covered`}
        </span>
        {gaps.length > 0 && (
          <span className="mt-1 block text-[var(--warn)]">
            No cover if they don&rsquo;t play: {gaps.map((g) => name(g.outId)).join(", ")}
          </span>
        )}
      </summary>
      <ul className="mt-2 space-y-1">
        {cover.map((c) => (
          <li key={c.outId} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-ink">{name(c.outId)}</span>
            <span className={`shrink-0 ${c.inId == null ? "text-[var(--warn)]" : "text-[var(--accent)]"}`}>
              {c.inId == null ? "no cover" : `→ ${name(c.inId)}`}
            </span>
          </li>
        ))}
      </ul>
      {shared.length > 0 && (
        <p className="mt-2 text-ink-faint" data-testid="bench-cover-shared">
          {shared.map(name).join(" and ")} can come on only once. If more than one of these doesn&rsquo;t
          play, FPL looks further down your bench for the next, taking only someone who played and
          keeps your formation legal.
          {clashes.length > 0 && (
            <span className="mt-1 block text-[var(--warn)]" data-testid="bench-cover-clash">
              Nobody else fits if both of these miss out:{" "}
              {clashes.map(([a, b]) => `${name(a)} and ${name(b)}`).join("; ")}.
            </span>
          )}
        </p>
      )}
    </details>
  );
}
