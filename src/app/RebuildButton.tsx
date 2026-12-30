"use client";

import { useEffect, useState } from "react";
import { REBUILD_TEXT, rebuildNow, type Rebuild } from "@/lib/transfersClient";
import { sgDateTime } from "@/lib/time";

const COOLDOWN_MS = 60_000;

// kept outside the component: it lives in a sheet, and closing and reopening that must not lose the
// answer or let a second rebuild start inside the cooldown
let last: { at: number; result: { rebuild: Rebuild; hint?: string } } | null = null;
const coolingFor = () => (last ? Math.max(0, last.at + COOLDOWN_MS - Date.now()) : 0);

/** Starts the forecast rebuild (fresh FPL data plus the optimiser) right now,
 * instead of waiting for the daily 03:00 UTC run. The squad on screen only
 * changes once the rebuild finishes and the page is refreshed. */
export default function RebuildButton({ builtAt }: { builtAt?: string }) {
  const [phase, setPhase] = useState<"idle" | "busy" | "cooldown">(() => (coolingFor() > 0 ? "cooldown" : "idle"));
  const [result, setResult] = useState<{ rebuild: Rebuild; hint?: string } | null>(() => (coolingFor() > 0 ? last!.result : null));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (phase !== "cooldown") return;
    const t = setTimeout(() => setPhase("idle"), coolingFor());
    return () => clearTimeout(t);
  }, [phase]);

  const go = async () => {
    setPhase("busy");
    setError(null);
    try {
      const r = await rebuildNow();
      last = { at: Date.now(), result: r };
      setResult(r);
      setPhase("cooldown");
    } catch (err) {
      setError((err as Error).message);
      setPhase("idle");
    }
  };

  const built = builtAt ? new Date(builtAt) : null;
  const builtText = built && !Number.isNaN(built.getTime()) ? sgDateTime(built.toISOString()) : null;

  return (
    <div className="space-y-1" data-testid="rebuild">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={go}
          disabled={phase !== "idle"}
          className="inline-flex h-11 items-center rounded-full border border-line px-4 text-xs font-semibold text-ink-soft transition-colors hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          {phase === "busy" ? "Starting…" : phase === "cooldown" ? "Rebuild requested" : "Rebuild now"}
        </button>
        {builtText && <span className="text-xs text-ink-faint">Forecast built {builtText}</span>}
      </div>
      {(result || error) && (
        <p role="status" className={`text-xs ${error || result?.rebuild === "scheduled" ? "text-[var(--warn)]" : "text-ink-soft"}`}>
          {error ?? (result?.rebuild === "scheduled" && result.hint ? `${REBUILD_TEXT.scheduled} ${result.hint}` : result ? REBUILD_TEXT[result.rebuild] : "")}
        </p>
      )}
    </div>
  );
}
