/* "Vs the Top 1k" for a finished gameweek's recap: the final gap to the Top 1k average, what they
 * captained, and the players who gained or cost you the most ground against them. Pure, over the
 * gameweek's picks, raw points and the frozen EO snapshot (data/eo/top1k-gw{N}.json).
 *
 * A player's effect = raw points × (your multiplier − EO/100). Summed over every player it is exactly
 * your points minus the group's average (both before hits). Your multipliers follow what happened:
 * automatic subs come on, and the vice gets the armband when the captain did not play. The snapshot's
 * EO is taken at the deadline, so the group's own auto-subs are not in it (the same as the live card). */

export type RecapVsPick = {
  element: number;
  position: number;
  multiplier: number;
  is_captain: boolean;
  is_vice_captain?: boolean;
};

export type RecapVsInputs = {
  picks: { picks: RecapVsPick[]; active_chip?: string | null; automatic_subs?: { element_in: number; element_out: number }[] };
  rawPoints: Record<number, number>;
  minutes: Record<number, number>;
  names: Record<number, string>;
  hit: number;
  group: { label: string; n: number; eo: Record<string, number>; captainPct?: Record<string, number>; avgHit?: number };
};

export type RecapVsLine = { name: string; points: number; effect: number };

export type RecapVsField = {
  label: string;
  n: number;
  /** your points after hits */
  me: number;
  /** the hit taken off `me` (0 for none) */
  hit: number;
  /** the group's average after its average hit */
  average: number;
  gained: RecapVsLine[];
  lost: RecapVsLine[];
  captain: { mine: string | null; theirs: string; theirsPct: number; minePct: number } | null;
};

export const RECAP_VS_SHOWN = 3;

/** Your multiplier per player as the gameweek actually played out. */
export function finalMultipliers(picks: RecapVsInputs["picks"], minutes: Record<number, number>): Record<number, number> {
  const mult: Record<number, number> = {};
  for (const p of picks.picks) mult[p.element] = p.multiplier;
  for (const s of picks.automatic_subs ?? []) {
    mult[s.element_out] = 0;
    mult[s.element_in] = Math.max(1, mult[s.element_in] ?? 0);
  }
  // FPL moves the armband to the vice when the captain plays no minutes. Its picks for a finished week may
  // already show that (vice on 2, or 3 under Triple Captain, captain on 0): then there is nothing to move.
  const cap = picks.picks.find((p) => p.is_captain);
  const vice = picks.picks.find((p) => p.is_vice_captain);
  const alreadyMoved = vice != null && (mult[vice.element] ?? 0) >= 2;
  if (cap && vice && !alreadyMoved && cap.multiplier >= 2 && (minutes[cap.element] ?? 0) === 0 && (minutes[vice.element] ?? 0) > 0 && (mult[vice.element] ?? 0) > 0) {
    mult[vice.element] = cap.multiplier;
    mult[cap.element] = 0;
  }
  return mult;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function buildRecapVsField(i: RecapVsInputs, shown = RECAP_VS_SHOWN): RecapVsField {
  const mult = finalMultipliers(i.picks, i.minutes);
  const eo = (id: number) => i.group.eo[String(id)] ?? 0;
  const raw = (id: number) => i.rawPoints[id] ?? 0;
  const ids = new Set<number>([...Object.keys(mult).map(Number), ...Object.keys(i.group.eo).map(Number)]);

  let mine = 0;
  let theirs = 0;
  const lines: (RecapVsLine & { id: number })[] = [];
  for (const id of ids) {
    const pts = raw(id);
    mine += (mult[id] ?? 0) * pts;
    theirs += (eo(id) / 100) * pts;
    const effect = pts * ((mult[id] ?? 0) - eo(id) / 100);
    if (Math.abs(effect) >= 0.05) lines.push({ id, name: i.names[id] ?? `#${id}`, points: pts, effect: round1(effect) });
  }
  const gained = lines.filter((l) => l.effect > 0).sort((a, b) => b.effect - a.effect).slice(0, shown);
  const lost = lines.filter((l) => l.effect < 0).sort((a, b) => a.effect - b.effect).slice(0, shown);

  let captain: RecapVsField["captain"] = null;
  const pct = i.group.captainPct;
  if (pct && Object.keys(pct).length) {
    const [topId, topPct] = Object.entries(pct).sort((a, b) => b[1] - a[1])[0];
    const myCap = Object.entries(mult).find(([, m]) => m >= 2)?.[0] ?? null;
    captain = {
      mine: myCap != null ? (i.names[Number(myCap)] ?? `#${myCap}`) : null,
      theirs: i.names[Number(topId)] ?? `#${topId}`,
      theirsPct: round1(topPct),
      minePct: myCap != null ? round1(pct[myCap] ?? 0) : 0,
    };
  }

  const strip = ({ name, points, effect }: RecapVsLine) => ({ name, points, effect });
  return {
    label: i.group.label,
    n: i.group.n,
    me: mine - i.hit,
    hit: i.hit,
    average: round1(theirs - (i.group.avgHit ?? 0)),
    gained: gained.map(strip),
    lost: lost.map(strip),
    captain,
  };
}

/** "−7.2 pts behind the Top 1k average" / "+3.0 pts ahead of …" / "level with …" */
export function recapVsHeadline(v: Pick<RecapVsField, "me" | "average" | "label">): { value: string; text: string; sign: 1 | 0 | -1 } {
  const d = round1(v.me - v.average);
  if (d === 0) return { value: "0.0", text: `level with the ${v.label} average`, sign: 0 };
  const value = `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}`;
  return d > 0 ? { value, text: `pts ahead of the ${v.label} average`, sign: 1 } : { value, text: `pts behind the ${v.label} average`, sign: -1 };
}

/** "Top 1k captained Haaland (40%). You had N.Jackson (3%)." — or "You were with 40% of the Top 1k on Haaland." */
export function recapCaptainLine(v: Pick<RecapVsField, "captain" | "label">): string | null {
  const c = v.captain;
  if (!c) return null;
  const pct = (n: number) => `${n % 1 === 0 ? n.toFixed(0) : n.toFixed(1)}%`;
  if (c.mine === c.theirs) return `You were with ${pct(c.theirsPct)} of the ${v.label} on ${c.theirs}.`;
  const first = `${v.label} captained ${c.theirs} (${pct(c.theirsPct)}).`;
  return c.mine ? `${first} You had ${c.mine} (${pct(c.minePct)}).` : first;
}
