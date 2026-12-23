import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* The fixture ticker names your outfield starters with the weakest runs by the model's xP (Nat, 22 Dec:
 * stats and decisions). Recomputed here from the forecast. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");

test("the ticker names the three outfield starters with the fewest xP over its weeks", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8"));
  type U = { gameweek: number; startingXi: number[]; players: { id: number; projectedPoints: number | null }[] };
  const up = (fc.upcoming as U[]).filter((u) => u.gameweek <= 38).slice(0, 5);
  const pos = new Map((fc.squad.players as { id: number; position: string; webName: string }[]).map((p) => [p.id, p]));
  const runs = up[0].startingXi
    .filter((id) => pos.get(id)!.position !== "GKP")
    .map((id) => ({ name: pos.get(id)!.webName, total: up.reduce((s, u) => s + (u.players.find((p) => p.id === id)?.projectedPoints ?? 0), 0) }))
    .sort((a, b) => a.total - b.total)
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
  await expect(line).toContainText(`xP over GW${up[0].gameweek}–${up[up.length - 1].gameweek}`);
  await expect(line).toContainText(runs.map((r) => `${r.name} ${r.total.toFixed(1)}`).join(" · "));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
