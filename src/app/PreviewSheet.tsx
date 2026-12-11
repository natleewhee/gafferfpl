"use client";

import { useState } from "react";
import type { PoolPlayer } from "@/lib/snapshots";
import type { TransferStore } from "@/lib/transferStore";
import type { PendingTransfer } from "@/lib/transfers";
import BottomSheet from "./BottomSheet";
import { Market, RecentForm } from "./PlayerStats";

/** What a tap on a previewed (saved-but-not-yet-rebuilt) player shows: who
 * they replace, the numbers that are known, and a way to undo the transfer. */
export default function PreviewSheet({
  incoming,
  replaces,
  outId,
  xp,
  gameweek,
  onUndone,
  onClose,
  store,
  applied = false,
  peek = false,
  recentGameweeks,
}: {
  incoming: PoolPlayer;
  replaces: string;
  outId: number;
  xp: number | null;
  gameweek: number;
  onUndone: (next: PendingTransfer[]) => void;
  onClose: () => void;
  /** Where the saved transfer lives (server or this phone); absent for a transfer made in FPL. */
  store?: TransferStore;
  /** A transfer already made in FPL (read from the live squad), not a saved one: nothing to undo. */
  applied?: boolean;
  /** Open as a short card first (used with the 3D pitch). */
  peek?: boolean;
  recentGameweeks?: number[];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!store) throw new Error("Nothing to undo here.");
      const r = await store.remove(outId, incoming.id);
      onUndone(r.transfers);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <BottomSheet label={applied ? `${incoming.webName} in your FPL squad` : `${incoming.webName} saved transfer preview`} onClose={onClose} peek={peek}>
      <p className="eyebrow">{applied ? "In your FPL squad now" : "Saved transfer · preview"}</p>
      <h3 className="text-lg font-semibold text-ink">{incoming.webName}</h3>
      <p className="mt-1 text-xs text-ink-soft">
        {applied
          ? `Replaces ${replaces}, a transfer already made in FPL after the last model build. The model re-picks the XI and captain at the next rebuild.`
          : store?.kind === "phone"
            ? `Replaces ${replaces}. A plan saved on this phone only: the XI and captain shown are re-picked here from the model's xP.`
            : `Replaces ${replaces}. This is a preview: the model re-picks the XI and captain at the next rebuild.`}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-line pt-3 text-xs">
        <dt className="text-ink-faint">GW{gameweek} projection</dt>
        <dd className="text-right font-mono text-[var(--accent)]">{xp != null ? `${xp.toFixed(1)} xP` : "—"}</dd>
        <dt className="text-ink-faint">Price</dt>
        <dd className="text-right font-mono text-ink">£{incoming.price.toFixed(1)}m</dd>
        <dt className="text-ink-faint">Form</dt>
        <dd className="text-right font-mono text-ink">{incoming.form.toFixed(1)}</dd>
      </dl>
      <RecentForm player={incoming} gameweeks={recentGameweeks} />
      <Market player={incoming} />
      {!applied && (
      <button
        type="button"
        onClick={undo}
        disabled={busy}
        className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-lg border border-line text-sm font-semibold text-ink-soft disabled:opacity-50"
      >
        {busy ? "Removing…" : `Undo ${replaces} → ${incoming.webName}`}
      </button>
      )}
      {error && <p className="mt-2 text-xs text-[var(--danger)]">{error}</p>}
    </BottomSheet>
  );
}
