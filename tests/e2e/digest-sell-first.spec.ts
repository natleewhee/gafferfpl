import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* The week digest's Sell first row and the captain's goal-or-assist chance (Nat, 22 Dec: stats and
 * decisions), recomputed from the forecast the same way as the fixture ticker and the shortlist. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");
const GOAL: Record<number, number> = { 1: 6, 2: 6, 3: 5, 4: 4 };

test("the digest names the two starters furthest below their position and the captain's return chance", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8"));
  type U = { gameweek: number; startingXi: number[]; players: { id: number; projectedPoints: number | null }[] };
  const up = (fc.upcoming as U[]).filter((u) => u.gameweek <= 38).slice(0, 5);
  const pos = new Map((fc.squad.players as { id: number; position: string; webName: string }[]).map((p) => [p.id, p]));
  const totals = new Map<string, number[]>();
  for (const p of fc.pool as { position: string; perGameweek: number[] }[]) {
    totals.set(p.position, [...(totals.get(p.position) ?? []), p.perGameweek.slice(0, up.length).reduce((s, x) => s + x, 0)]);
  }
  const bar = (position: string) => {
    const top = [...totals.get(position)!].sort((a, b) => b - a).slice(0, 20);
    return top.reduce((s, x) => s + x, 0) / top.length;
  };
  const sell = up[0].startingXi
    .filter((id) => pos.get(id)!.position !== "GKP")
    .map((id) => ({ name: pos.get(id)!.webName, gap: up.reduce((s, u) => s + (u.players.find((p) => p.id === id)?.projectedPoints ?? 0), 0) - bar(pos.get(id)!.position) }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, 2);
  const cap = (fc.pool as { id: number; elementType: number; components: { goals: number; assists: number } }[]).find((p) => p.id === fc.captain.id)!;
  const lam = Math.max(0, cap.components.goals) / GOAL[cap.elementType] + Math.max(0, cap.components.assists) / 3;

  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
  await expect(page.getByTestId("digest-captain-return")).toHaveText(` · ${Math.round((1 - Math.exp(-lam)) * 100)}% goal or assist`);
  const row = page.getByTestId("digest-sell");
  await expect(row).toContainText(sell.map((s) => `${s.name} ${s.gap < 0 ? "−" : "+"}${Math.abs(s.gap).toFixed(1)}`).join(" · "));
  await expect(row).toContainText(`vs the top 20 at their position, next ${up.length} GW`);
  const box = await row.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(43.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
