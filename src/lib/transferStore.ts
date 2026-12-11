import { dedupeTransfers, sameTransfer, type PendingTransfer } from "./transfers";
import { removeTransfer, saveTransfer, type TransferResult } from "./transfersClient";

/* Where a saved transfer lives. The app's own team saves to the server, which commits it and
 * rebuilds the forecast. Any other team (a guest) saves on this phone only: localStorage, never
 * sent anywhere (Nat, 11 Dec). The pitch, XI, captain and checklist read the pending list the
 * same way for both; only the model's full rebuild is the server's alone. */

export type TransferStore = {
  kind: "server" | "phone";
  save: (outId: number, inId: number, note?: string) => Promise<TransferResult>;
  remove: (outId: number, inId: number) => Promise<TransferResult>;
};

/** The week a plan is for: the forecast's target gameweek and its deadline. A guest forecast
 * carries no cutoff, so the plan carries its own: it is dropped once the forecast targets another
 * week or the deadline has passed, whichever comes first. */
export type PlanWeek = { gameweek: number; deadline: string | null };
export type PhoneFile = { gameweek: number; deadline: string | null; transfers: PendingTransfer[] };

export const phoneKey = (teamId: string) => `gaffer-phone-transfers:${teamId}`;

function planExpired(deadline: string | null, now: Date): boolean {
  const ms = deadline ? Date.parse(deadline) : NaN;
  return Number.isFinite(ms) && now.getTime() >= ms;
}

/** A guest's saved plan: this phone's list if it is for this week and the week's deadline has not
 * passed; otherwise nothing. Pure, so it can be tested. */
export function phonePending(file: unknown, week: PlanWeek, now: Date): PendingTransfer[] {
  if (!file || typeof file !== "object") return [];
  const f = file as Partial<PhoneFile>;
  if (f.gameweek !== week.gameweek || !Array.isArray(f.transfers)) return [];
  if (planExpired(f.deadline ?? week.deadline, now)) return [];
  const valid = f.transfers.filter(
    (t): t is PendingTransfer => !!t && Number.isFinite(t.out) && Number.isFinite(t.in),
  );
  return dedupeTransfers(valid);
}

/** The next list after saving out → in, and whether it was already there. Pure. */
export function addTransfer(
  current: PendingTransfer[],
  outId: number,
  inId: number,
  note: string | undefined,
  now: Date,
): { transfers: PendingTransfer[]; duplicate: boolean } {
  const t: PendingTransfer = { out: outId, in: inId, ...(note ? { note } : {}), savedAt: now.toISOString() };
  if (current.some((c) => sameTransfer(c, t))) return { transfers: current, duplicate: true };
  return { transfers: [...current, t], duplicate: false };
}

function read(storage: Storage | null, teamId: string): unknown {
  try {
    const raw = storage?.getItem(phoneKey(teamId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(storage: Storage | null, teamId: string, file: PhoneFile) {
  if (!storage) throw new Error("This browser won't keep a plan (storage is off or full).");
  try {
    storage.setItem(phoneKey(teamId), JSON.stringify(file));
  } catch {
    throw new Error("This browser won't keep a plan (storage is off or full).");
  }
}

function localStorageOrNull(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readPhoneTransfers(teamId: string, week: PlanWeek): PendingTransfer[] {
  return phonePending(read(localStorageOrNull(), teamId), week, new Date());
}

export function phoneStore(
  teamId: string,
  week: PlanWeek,
  storage: Storage | null = localStorageOrNull(),
  now: () => Date = () => new Date(),
): TransferStore {
  const current = () => phonePending(read(storage, teamId), week, now());
  const file = (transfers: PendingTransfer[]): PhoneFile => ({ gameweek: week.gameweek, deadline: week.deadline, transfers });
  return {
    kind: "phone",
    async save(outId, inId, note) {
      if (planExpired(week.deadline, now())) throw new Error("This gameweek's deadline has passed: reload for the next one.");
      const { transfers, duplicate } = addTransfer(current(), outId, inId, note, now());
      write(storage, teamId, file(transfers));
      return { transfers, rebuild: "none", duplicate };
    },
    async remove(outId, inId) {
      const transfers = current().filter((t) => !(t.out === outId && t.in === inId));
      write(storage, teamId, file(transfers));
      return { transfers, rebuild: "none", duplicate: false };
    },
  };
}

export function serverStore(basedOnGw: number, cutoff: string | null): TransferStore {
  return {
    kind: "server",
    save: (outId, inId, note = "") => saveTransfer(outId, inId, basedOnGw, note, cutoff),
    remove: (outId, inId) => removeTransfer(outId, inId),
  };
}

/** What a save says afterwards when the plan only lives on this phone. */
export const PHONE_TEXT =
  "Saved on this phone only, never sent anywhere. The pitch, XI, captain and checklist show it now; the plan clears itself at this gameweek's deadline.";
