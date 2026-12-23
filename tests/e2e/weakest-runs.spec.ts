import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* The fixture ticker names your outfield starters with the weakest runs by the model's xP (Nat, 22 Dec:
 * stats and decisions). Recomputed here from the forecast. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");

test("the ticker names the three outfield starters furthest below the top 20 at their position", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8"));
  type U = { gameweek: number; startingXi: number[]; players: { id: number; projectedPoints: number | null }[] };
  const up = (fc.upcoming as U[]).filter((u) => u.gameweek <= 38).slice(0, 5);
  const pos = new Map((fc.squad.players as { id: number; position: string; webName: string }[]).map((p) => [p.id, p]));
  const span = up.length;
  const totalsByPos = new Map<string, number[]>();
  for (const p of fc.pool as { position: string; perGameweek: number[] }[]) {
    totalsByPos.set(p.position, [...(totalsByPos.get(p.position) ?? []), p.perGameweek.slice(0, span).reduce((s, x) => s + x, 0)]);
  }
  const bar = (position: string) => {
    const top = [...totalsByPos.get(position)!].sort((a, b) => b - a).slice(0, 20);
    return top.reduce((s, x) => s + x, 0) / top.length;
  };
  const runs = up[0].startingXi
    .filter((id) => pos.get(id)!.position !== "GKP")
    .map((id) => ({
      name: pos.get(id)!.webName,
      gap: up.reduce((s, u) => s + (u.players.find((p) => p.id === id)?.projectedPoints ?? 0), 0) - bar(pos.get(id)!.position),
    }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, 3);

  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
  const ticker = page.getByTestId("fixture-ticker");
  await ticker.locator("summary").click();
  const line = page.getByTestId("weakest-runs");
  await expect(line).toBeVisible();
  await expect(line).toContainText(`Furthest below the top 20 at their position (model xP over GW${up[0].gameweek}–${up[up.length - 1].gameweek}`);
  await expect(line).toContainText(runs.map((r) => `${r.name} ${r.gap < 0 ? "−" : "+"}${Math.abs(r.gap).toFixed(1)}`).join(" · "));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
