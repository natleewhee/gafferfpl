/* The Next half's answers in one place: the captain the pitch shows and the week's best transfer.
 * Shared by the "at a glance" digest and This week's decisions, so the two never disagree. */

import type { Forecast } from "./snapshots";
import { lineupFor, resolveSwaps, type PendingSwap } from "./squadView";

export type CaptainPick = {
  /** the armband's player id (as the pitch shows it): a transferred-in captain's own id, not his slot's */
  id: number | null;
  name: string | null;
  viceName: string | null;
  /** the model's captain over its vice; dropped once transfers move the armband */
  edge: Forecast["captainEdge"] | null;
  /** saved or made transfers moved the armband (capMoved) or only the vice (viceMoved) */
  capMoved: boolean;
  viceMoved: boolean;
};

/** The captain the pitch shows: the model's, unless saved or made transfers moved the armband. */
export function captainPick(
  forecast: Forecast,
  liveSquad?: { id: number; position: string }[] | null,
  pending?: PendingSwap[],
  pool?: Forecast["pool"],
): CaptainPick {
  const resolved = resolveSwaps(forecast, liveSquad, pending, pool);
  const lineup = lineupFor(forecast, resolved);
  const byId = new Map(forecast.squad.players.map((p) => [p.id, p]));
  const nameOf = (id: number | null | undefined) =>
    id == null ? null : (resolved.swaps.get(id)?.webName ?? byId.get(id)?.webName ?? null);
  const swapped = resolved.swaps.size > 0;
  const capMoved = !!lineup && swapped && lineup.captainChanged;
  const viceMoved = !!lineup && swapped && !capMoved && lineup.viceChanged;
  const moved = capMoved || viceMoved;
  return {
    id: moved
      ? lineup!.captain == null
        ? null
        : (resolved.swaps.get(lineup!.captain)?.id ?? lineup!.captain)
      : (forecast.captain?.id ?? null),
    name: moved ? nameOf(lineup!.captain) : (forecast.captain?.webName ?? null),
    viceName: moved ? nameOf(lineup!.vice) : (forecast.viceCaptain?.webName ?? null),
    edge: moved ? null : (forecast.captainEdge ?? null),
    capMoved,
    viceMoved,
  };
}

export type BestTransfer =
  | { kind: "none" }
  | { kind: "roll" }
  | {
      kind: "move";
      out: string[];
      in: string[];
      outIds: number[];
      inIds: number[];
      /** the XI's projected points over `gws` gameweeks with the move, net of any hit */
      projected: number;
      /** how many gameweeks the move was judged on */
      gws: number;
      /** what the move adds over rolling the transfer, when the roll is among the scenarios; else null */
      gain: number | null;
      hit: number;
    };

/** Gameweeks the headline transfer is judged on (engine/config.py TRANSFER_ADVICE_GWS has the evidence:
 * one gameweek chased the next fixture and cost real points against three). */
export const TRANSFER_GWS = 3;

/** This week's best transfer, judged on the next three gameweeks. A scenario's netPoints is the whole XI's projected total, not a gain:
 * the gain is measured against the no-transfer scenario of the same window (until 21 Dec the checklist
 * printed the total, "+60.3 net pts", as if it were the gain). */
export function bestTransfer(forecast: Forecast): BestTransfer {
  const byHorizon = forecast.scenarios?.byHorizon;
  const long = byHorizon?.[String(TRANSFER_GWS)] ?? [];
  const gws = long.length ? TRANSFER_GWS : 1;
  const options = long.length ? long : (byHorizon?.["1"] ?? []);
  const top = options[0];
  if (!top) return { kind: "none" };
  if (top.transfersIn.length === 0) return { kind: "roll" };
  const roll = options.find((s) => s.transfersIn.length === 0);
  return {
    kind: "move",
    out: top.transfersOut.map((p) => p.webName ?? "?"),
    in: top.transfersIn.map((p) => p.webName ?? "?"),
    outIds: top.transfersOut.map((p) => p.id),
    inIds: top.transfersIn.map((p) => p.id),
    projected: top.netPoints,
    gws,
    gain: roll ? top.netPoints - roll.netPoints : null,
    hit: top.hitCost ?? 0,
  };
}

/** "over 3 GWs", or "this week" for a one-gameweek window. */
export const windowText = (gws: number) => (gws > 1 ? `over ${gws} GWs` : "this week");

/** "+2.2 pts on rolling it over 3 GWs", or just the projection when the roll isn't listed. */
export function transferSentence(t: BestTransfer): string {
  if (t.kind === "none") return "No transfer scenario available yet.";
  if (t.kind === "roll") return "Rolling your transfer is the best move — no swap clears the gap.";
  const points =
    t.gain == null
      ? `${t.projected.toFixed(1)} projected`
      : `${t.gain >= 0 ? "+" : "−"}${Math.abs(t.gain).toFixed(1)} pts on rolling it`;
  const hit = t.hit > 0 ? `, after a −${t.hit} hit` : "";
  return `Best move: ${t.out.join(", ")} → ${t.in.join(", ")} (${points} ${windowText(t.gws)}${hit})`;
}
