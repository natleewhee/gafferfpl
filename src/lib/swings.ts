/* The "Swings" list under the Vs the field card: the last few scoring events, each priced against the
 * chosen group ("Haaland goal +4 → −3.8 vs Top 1k").
 *
 * FPL gives running totals per scoring category, not a list of events, so an event is found by
 * comparing one poll with the one before. To survive a reload, the totals of the last poll are kept
 * in local storage with the events found so far; the first poll after a reload is compared with them.
 * An event keeps my multiplier from when it happened; the group's EO is applied when it is shown,
 * so switching group re-prices the same events. Pure: storage and React live in the component. */

import type { LiveElement } from "@/lib/liveBlend";
import { eventImpact, type Multipliers } from "@/lib/importance";
import { statLabel } from "@/lib/liveLabels";
import { signedPts } from "@/lib/vsField";

/** Player id -> [identifier, points, value] for each scoring category that scored. Minutes are left out. */
export type Totals = Record<string, [string, number, number][]>;

export type SwingEvent = {
  key: string;
  playerId: number;
  identifier: string;
  label: string; // "goal", "2 assists", "bonus", "red card removed"
  points: number; // raw points of the event, before any multiplier
  mult: number; // my multiplier for him when it happened
  at: string; // ISO time of the poll that saw it
};

export type SwingStore = {
  gw: number;
  squadKey: string; // my fifteen, so another manager's events never mix in
  totals: Totals;
  events: SwingEvent[];
};

export const SWING_STORAGE_KEY = "gafferfpl:swings";
export const MAX_STORED_EVENTS = 40;
export const SHOWN_SWINGS = 5;

const NAMES: Record<string, [string, string]> = {
  goals_scored: ["goal", "goals"],
  assists: ["assist", "assists"],
  clean_sheets: ["clean sheet", "clean sheets"],
  yellow_cards: ["yellow card", "yellow cards"],
  red_cards: ["red card", "red cards"],
  penalties_saved: ["penalty save", "penalty saves"],
  penalties_missed: ["penalty miss", "penalty misses"],
  own_goals: ["own goal", "own goals"],
  saves: ["save point", "save points"],
  goals_conceded: ["goal conceded", "goals conceded"],
  defensive_contribution: ["defensive contribution", "defensive contributions"],
  bonus: ["bonus", "bonus"],
};
// categories whose value is a running count that is not a number of events (3 saves = 1 point; bonus is 1 to 3)
const NOT_COUNTED = new Set(["saves", "bonus", "goals_conceded", "defensive_contribution"]);

/** Wording for a change in one category: `count` is the change in its value (negative: taken away, e.g. by VAR). */
export function eventLabel(identifier: string, count: number): string {
  const [one, many] = NAMES[identifier] ?? [statLabel(identifier).toLowerCase(), statLabel(identifier).toLowerCase()];
  if (count < 0 && !NOT_COUNTED.has(identifier)) {
    const n = -count;
    return `${n > 1 ? `${n} ${many}` : one} removed`;
  }
  if (NOT_COUNTED.has(identifier) || count === 1) return one;
  return `${count} ${many}`;
}

/** The scoring totals of every player who has scored anything but minutes. */
export function totalsOf(live: Record<number, Pick<LiveElement, "breakdown"> | undefined>): Totals {
  const out: Totals = {};
  for (const [k, el] of Object.entries(live)) {
    const rows = (el?.breakdown ?? []).filter((b) => b.points !== 0 && b.identifier !== "minutes").map((b): [string, number, number] => [b.identifier, b.points, b.value]);
    if (rows.length > 0) out[k] = rows;
  }
  return out;
}

export const squadKeyOf = (mult: Multipliers): string =>
  Object.keys(mult).map(Number).sort((a, b) => a - b).join(",");

/** Events between two sets of totals: every category whose points changed. */
export function diffTotals(prev: Totals, cur: Totals): { playerId: number; identifier: string; points: number; count: number }[] {
  const out: { playerId: number; identifier: string; points: number; count: number }[] = [];
  const ids = new Set([...Object.keys(prev), ...Object.keys(cur)]);
  for (const id of ids) {
    const before = new Map((prev[id] ?? []).map(([i, p, v]) => [i, { p, v }]));
    const after = new Map((cur[id] ?? []).map(([i, p, v]) => [i, { p, v }]));
    for (const identifier of new Set([...before.keys(), ...after.keys()])) {
      const a = before.get(identifier) ?? { p: 0, v: 0 };
      const b = after.get(identifier) ?? { p: 0, v: 0 };
      if (a.p === b.p) continue;
      out.push({ playerId: Number(id), identifier, points: b.p - a.p, count: b.v - a.v });
    }
  }
  return out;
}

/** Folds a new poll into the store. With no usable earlier totals (first poll ever, a new gameweek or a different
 * squad) the poll becomes the baseline and no events are made up. `baseline` is the previous poll's totals when the
 * app has them in memory. */
export function advanceStore(
  store: SwingStore | null,
  poll: { gameweek: number; generatedAt: string; live: Record<number, Pick<LiveElement, "breakdown"> | undefined> },
  mult: Multipliers,
  baseline?: Totals | null,
  /** Which scoring categories to keep, and how many events; every category and MAX_STORED_EVENTS by default. */
  { keep, max = MAX_STORED_EVENTS }: { keep?: ReadonlySet<string>; max?: number } = {},
): SwingStore {
  const squadKey = squadKeyOf(mult);
  const totals = totalsOf(poll.live);
  const same = store && store.gw === poll.gameweek && store.squadKey === squadKey;
  const before = same ? store.totals : baseline ?? null;
  const kept = same ? store.events : [];
  if (!before) return { gw: poll.gameweek, squadKey, totals, events: kept };
  const fresh: SwingEvent[] = diffTotals(before, totals)
    .filter((d) => !keep || keep.has(d.identifier))
    .map((d) => ({
      key: `${poll.generatedAt}:${d.playerId}:${d.identifier}`,
      playerId: d.playerId,
      identifier: d.identifier,
      label: eventLabel(d.identifier, d.count),
      points: d.points,
      mult: mult[d.playerId] ?? 0,
      at: poll.generatedAt,
    }))
    .sort((a, b) => a.playerId - b.playerId || (a.identifier < b.identifier ? -1 : 1));
  const seen = new Set(kept.map((e) => e.key));
  const events = [...kept, ...fresh.filter((e) => !seen.has(e.key))].slice(-max);
  return { gw: poll.gameweek, squadKey, totals, events };
}

/** A stored value that is not a well-formed store (an older build, edited by hand) is dropped. */
export function parseStore(raw: unknown): SwingStore | null {
  const s = raw as Partial<SwingStore> | null;
  if (!s || typeof s !== "object" || typeof s.gw !== "number" || typeof s.squadKey !== "string") return null;
  if (!s.totals || typeof s.totals !== "object" || !Array.isArray(s.events)) return null;
  const ok = s.events.every(
    (e) => e && typeof e.key === "string" && typeof e.playerId === "number" && typeof e.label === "string" && typeof e.points === "number" && typeof e.mult === "number",
  );
  return ok ? (s as SwingStore) : null;
}

export type SwingLine = { key: string; text: string; impact: number };

/** The newest events first, priced against one group and worded "Haaland goal +4 → −3.8 vs Top 1k". An event that is
 * worth nothing to this comparison (a player neither of us has) is skipped, as is one whose player has no known name. */
export function swingLines(args: {
  events: SwingEvent[];
  eo: Record<string, number>;
  groupLabel: string;
  names: Record<number, string>;
  limit?: number;
}): SwingLine[] {
  const out: SwingLine[] = [];
  for (const e of [...args.events].reverse()) {
    const name = args.names[e.playerId];
    if (!name) continue;
    const impact = eventImpact(e.points, e.mult, args.eo[String(e.playerId)] ?? 0);
    if (Math.abs(impact) < 0.05) continue;
    out.push({ key: e.key, impact, text: `${name} ${e.label} ${signedPts(e.points, 0)} → ${signedPts(impact)} vs ${args.groupLabel}` });
    if (out.length >= (args.limit ?? SHOWN_SWINGS)) break;
  }
  return out;
}
