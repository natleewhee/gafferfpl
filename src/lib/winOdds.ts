import type { LeagueSquadResponse, LeagueSquadRow } from "@/app/api/league/squad/route";

/** How lumpy a player's remaining points are: they are drawn as `c * Poisson(mean / c)`, which keeps the
 * mean at the app's xP and gives variance `c * mean`. Checked on GW3-18 of 2026/27, predictions against
 * real points: one player's own spread is about 3 times his xP. 4 gave the best-matched odds over 2,285
 * part-played duels between made-up popular teams, as team-mates' points also move together. */
export const OVERDISPERSION = 4;

export type Side = {
  /** Points already banked by the effective XI. */
  banked: number;
  /** What those points should lose: clean sheets and bonus still showing that may go (0 or below). */
  atRisk?: number;
  /** Remaining-points means (already captain-multiplied) of players still to come. */
  pending: { id: number; mean: number; mult: number }[];
};

export function effectiveRows(squad: Pick<LeagueSquadResponse, "rows" | "chip">): LeagueSquadRow[] {
  if (squad.chip === "BB") return squad.rows;
  return squad.rows.filter((r) => (!r.isBench && !r.subbedOut) || r.subbedIn);
}

export function sideFrom(squad: Pick<LeagueSquadResponse, "rows" | "chip">): Side {
  const rows = effectiveRows(squad);
  const captainMult = squad.chip === "TC" ? 3 : 2;
  return {
    banked: rows.reduce((s, r) => s + r.pointsSoFar, 0),
    atRisk: rows.reduce((s, r) => s + Math.min(0, r.remainingXp), 0),
    pending: rows
      .filter((r) => (r.status === "notStarted" || r.status === "playing") && r.remainingXp > 0)
      .map((r) => ({ id: r.id, mean: r.remainingXp, mult: r.isArmband ? captainMult : 1 })),
  };
}

/** Small deterministic PRNG so the same inputs always show the same odds
 * (no flicker between polls that changed nothing). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(lambda: number, rand: () => number): number {
  if (lambda <= 0) return 0;
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rand();
  } while (p > limit);
  return k - 1;
}

export type DuelOdds = {
  /** Chance A finishes strictly above B. */
  win: number;
  draw: number;
  lose: number;
  meanA: number;
  meanB: number;
};

/** Plays out what is left many times. A player both sides own is drawn once and counts for both: he can't
 * haul for one of you and blank for the other. */
export function simulateDuel(a: Side, b: Side, runs = 4000, seed = 1): DuelOdds {
  const rand = mulberry32(seed);
  const left = new Map<number, { base: number; a: number; b: number }>();
  for (const [side, key] of [[a, "a"], [b, "b"]] as const) {
    for (const p of side.pending) {
      const row = left.get(p.id) ?? { base: p.mean / p.mult, a: 0, b: 0 };
      row[key] += p.mult;
      left.set(p.id, row);
    }
  }
  const startA = a.banked + (a.atRisk ?? 0);
  const startB = b.banked + (b.atRisk ?? 0);
  let win = 0;
  let tie = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < runs; i++) {
    let x = startA;
    let y = startB;
    for (const p of left.values()) {
      const points = OVERDISPERSION * poisson(p.base / OVERDISPERSION, rand);
      x += points * p.a;
      y += points * p.b;
    }
    sumA += x;
    sumB += y;
    // real scores are whole numbers: within half a point is level
    if (Math.abs(x - y) < 0.5) tie++;
    else if (x > y) win++;
  }
  return {
    win: win / runs,
    draw: tie / runs,
    lose: (runs - win - tie) / runs,
    meanA: sumA / runs,
    meanB: sumB / runs,
  };
}

/** Players only one side holds (ignoring bench). */
export function differentials(a: LeagueSquadResponse, b: LeagueSquadResponse) {
  const ax = effectiveRows(a);
  const bx = effectiveRows(b);
  const bIds = new Set(bx.map((r) => r.id));
  const aIds = new Set(ax.map((r) => r.id));
  return {
    onlyA: ax.filter((r) => !bIds.has(r.id)),
    onlyB: bx.filter((r) => !aIds.has(r.id)),
  };
}

export function oddsLine(odds: DuelOdds, rivalName: string): string {
  const pct = Math.round(odds.win * 100);
  if (pct >= 99) return `Basically done: you beat ${rivalName}`;
  if (pct <= 1) return `${rivalName} has this one`;
  if (pct >= 50) return `${pct}% you finish above ${rivalName}`;
  return `${pct}% you overtake ${rivalName}`;
}
