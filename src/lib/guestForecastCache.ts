/** A guest's last forecast, saved on their phone (Cache Storage, not localStorage: the payload is
 * about 650 KB). Nothing here is sent anywhere. It lets the app open on a returning guest's squad
 * straight away, and keep showing it when FPL refuses or can't be reached.
 *
 * The last two teams are kept, keyed by team ID. Cache Storage can be missing or throw (private
 * mode, storage full, an insecure page), so every access is wrapped: on any failure the cache
 * simply reads as empty and writes do nothing. */
import type { Forecast } from "@/lib/snapshots";
import { sgDayTime } from "@/lib/time";

export const CACHE_NAME = "gafferfpl-guest-forecast-v1";
/** How many teams are kept; the least recently saved is dropped first. */
export const KEEP_TEAMS = 2;
/** Bump when the stored record's shape changes: older records then read as empty. */
const RECORD_VERSION = 1;
const INDEX_URL = "/__guest-forecast/index";

const entryUrl = (teamId: string) => `/__guest-forecast/${teamId}`;

/** The slice of CacheStorage this file uses, so tests can pass a fake. */
export type CacheStorageLike = { open(name: string): Promise<CacheLike> };
type CacheLike = {
  match(url: string): Promise<Response | undefined>;
  put(url: string, res: Response): Promise<void>;
  delete(url: string): Promise<boolean>;
};

export type CachedForecast = { forecast: Forecast; savedAt: string };

function defaultStore(): CacheStorageLike | null {
  try {
    return typeof caches === "undefined" ? null : (caches as unknown as CacheStorageLike);
  } catch {
    return null;
  }
}

/** The team IDs to keep after saving `id` (most recent first), and the ones to drop. */
export function rememberTeam(index: string[], id: string, keep = KEEP_TEAMS): { index: string[]; evicted: string[] } {
  const next = [id, ...index.filter((x) => x !== id)];
  return { index: next.slice(0, keep), evicted: next.slice(keep) };
}

function isForecastShape(f: unknown): f is Forecast {
  const o = f as Partial<Forecast> | null;
  return (
    !!o &&
    typeof o.generatedAt === "string" &&
    typeof o.targetGameweek === "number" &&
    typeof o.basedOnGameweek === "number" &&
    !!o.squad &&
    Array.isArray(o.squad.players)
  );
}

async function readIndex(cache: CacheLike): Promise<string[]> {
  try {
    const res = await cache.match(INDEX_URL);
    const json: unknown = res ? await res.json() : [];
    return Array.isArray(json) ? json.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function readCachedForecast(teamId: string, store: CacheStorageLike | null = defaultStore()): Promise<CachedForecast | null> {
  if (!store) return null;
  try {
    const cache = await store.open(CACHE_NAME);
    const res = await cache.match(entryUrl(teamId));
    if (!res) return null;
    const rec = (await res.json()) as { v?: number; savedAt?: unknown; forecast?: unknown } | null;
    if (!rec || rec.v !== RECORD_VERSION || typeof rec.savedAt !== "string" || !isForecastShape(rec.forecast)) return null;
    return { forecast: rec.forecast, savedAt: rec.savedAt };
  } catch {
    return null;
  }
}

/** Saves `forecast` for `teamId` and drops all but the last two teams. Never throws. */
export async function saveCachedForecast(
  teamId: string,
  forecast: Forecast,
  now: Date = new Date(),
  store: CacheStorageLike | null = defaultStore(),
): Promise<void> {
  if (!store) return;
  try {
    const cache = await store.open(CACHE_NAME);
    const body = JSON.stringify({ v: RECORD_VERSION, savedAt: now.toISOString(), forecast });
    await cache.put(entryUrl(teamId), new Response(body, { headers: { "content-type": "application/json" } }));
    const { index, evicted } = rememberTeam(await readIndex(cache), teamId);
    await cache.put(INDEX_URL, new Response(JSON.stringify(index), { headers: { "content-type": "application/json" } }));
    for (const id of evicted) await cache.delete(entryUrl(id));
  } catch {
    // no cache: the app works as it did before, just without the fallback
  }
}

/** Forgets one team (the person chose "Change team" and left it). Never throws. */
export async function clearCachedForecast(teamId: string, store: CacheStorageLike | null = defaultStore()): Promise<void> {
  if (!store) return;
  try {
    const cache = await store.open(CACHE_NAME);
    await cache.delete(entryUrl(teamId));
    const index = (await readIndex(cache)).filter((x) => x !== teamId);
    await cache.put(INDEX_URL, new Response(JSON.stringify(index), { headers: { "content-type": "application/json" } }));
  } catch {
    // nothing to clear
  }
}

/** The note shown over a saved forecast when the refresh failed. Times are SGT. */
export function savedForecastNote(
  c: { savedAt: string; targetGameweek: number; deadlineTime?: string | null },
  nowMs: number,
  offline = false,
): string {
  const why = offline ? "You seem to be offline." : "FPL isn't answering right now.";
  let note = `Showing your forecast from ${sgDayTime(c.savedAt)}. ${why}`;
  const deadline = c.deadlineTime ? Date.parse(c.deadlineTime) : NaN;
  if (Number.isFinite(deadline) && deadline <= nowMs) {
    note += ` GW${c.targetGameweek}'s deadline has passed, so this squad may be out of date.`;
  }
  return note;
}
