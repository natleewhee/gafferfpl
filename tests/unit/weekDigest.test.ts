import { test } from "node:test";
import assert from "node:assert/strict";
import { bestTransfer, transferSentence } from "@/lib/weekDigest";
import type { Forecast } from "@/lib/snapshots";

const p = (webName: string) => ({ webName }) as never;
const sc = (out: string[], inn: string[], netPoints: number, hitCost = 0) =>
  ({ transfersOut: out.map(p), transfersIn: inn.map(p), netPoints, hitCost }) as never;
const fc = (week: unknown[], three: unknown[] = []) => ({ scenarios: { byHorizon: { "1": week, "3": three } } }) as unknown as Forecast;

test("the gain is measured against rolling the transfer, not the XI's whole total", () => {
  const t = bestTransfer(fc([sc(["Calafiori", "Tavernier"], ["Branthwaite", "Barnes"], 60.27), sc(["Calafiori"], ["Hill"], 59.5), sc([], [], 58.1)]));
  assert.equal(t.kind, "move");
  if (t.kind !== "move") return;
  assert.ok(Math.abs(t.gain! - 2.17) < 1e-9);
  assert.equal(
    transferSentence(t),
    "Best move: Calafiori, Tavernier → Branthwaite, Barnes (+2.2 pts on rolling it this week)",
  );
});

test("without a roll among the scenarios there is no gain to claim, only the projection", () => {
  const t = bestTransfer(fc([sc(["A"], ["B"], 61, 4)]));
  assert.equal(transferSentence(t), "Best move: A → B (61.0 projected this week, after a −4 hit)");
});

test("the move is judged on the next three gameweeks, not on this one alone", () => {
  // B wins this week by 2, C wins the next three by 3
  const t = bestTransfer(fc([sc(["A"], ["B"], 62), sc([], [], 60)], [sc(["A"], ["C"], 183), sc([], [], 180)]));
  assert.equal(transferSentence(t), "Best move: A → C (+3.0 pts on rolling it over 3 GWs)");
  // a one-week gain that the next weeks take back is a roll
  assert.deepEqual(bestTransfer(fc([sc(["A"], ["B"], 62), sc([], [], 60)], [sc([], [], 180), sc(["A"], ["B"], 179)])), { kind: "roll" });
});

test("rolling first, or no scenarios at all", () => {
  assert.deepEqual(bestTransfer(fc([sc([], [], 58)])), { kind: "roll" });
  assert.deepEqual(bestTransfer(fc([])), { kind: "none" });
});

test("after a transfer moves the armband to the player bought, the captain id is his, never his slot's", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { captainPick } = await import("@/lib/weekDigest");
  const dir = join(process.cwd(), "data", "forecast");
  const f = readdirSync(dir).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(dir, f), "utf8")) as Forecast;
  const pool = fc.pool!;
  const xp = (id: number) => pool.find((p) => p.id === id)?.perGameweek[0] ?? 0;
  const cap = fc.captain!.id;
  const owned = new Set(fc.squad.players.map((p) => p.id));
  const posOf = (id: number) => fc.squad.players.find((p) => p.id === id)!.position;
  // sell the captain like for like, then buy an unowned player who beats everyone left, for a squad
  // player at his position: the armband has to go to the player bought
  const capIn = pool.filter((p) => p.position === posOf(cap) && !owned.has(p.id)).sort((a, b) => b.perGameweek[0] - a.perGameweek[0])[0];
  const restBest = Math.max(...[...owned].filter((id) => id !== cap).map(xp), capIn.perGameweek[0]);
  // the snapshot changes nightly and may hold no such player, so lift the best unowned one above the rest
  const inXi = (position: string) => fc.squad.startingXi.some((id) => id !== cap && posOf(id) === position);
  const star = pool.filter((p) => !owned.has(p.id) && p.id !== capIn.id && inXi(p.position)).sort((a, b) => b.perGameweek[0] - a.perGameweek[0])[0];
  star.perGameweek[0] = Math.max(star.perGameweek[0], restBest + 1);
  const sold = fc.squad.startingXi.filter((id) => id !== cap && posOf(id) === star.position).sort((a, b) => xp(a) - xp(b))[0];
  const pick = captainPick(fc, null, [{ out: cap, in: capIn.id }, { out: sold, in: star.id }], pool);
  assert.ok(pick.capMoved);
  assert.equal(pick.name, star.webName);
  assert.equal(pick.id, star.id, "the bought player's id, not the slot of the player he replaced");
});
