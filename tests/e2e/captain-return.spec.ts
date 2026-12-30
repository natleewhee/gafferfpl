import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";
import { openFold } from "./folds";

/* Each captain candidate's chance of a goal or assist (Nat, 22 Dec: stats and decisions), recomputed here
 * from the forecast's components. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");
const GOAL: Record<number, number> = { 1: 6, 2: 6, 3: 5, 4: 4 };

test("the shortlist gives each candidate's chance of a goal or assist, and of two or more", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8"));
  const pool = new Map((fc.pool as { id: number; elementType: number; components?: { goals: number; assists: number } }[]).map((p) => [p.id, p]));
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
  await openFold(page, "captain-fold");
  const rows = page.getByTestId("captain-shortlist").locator("li");
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const id = Number(await row.getAttribute("data-player-id"));
    const p = pool.get(id)!;
    const lam = Math.max(0, p.components!.goals) / GOAL[p.elementType] + Math.max(0, p.components!.assists) / 3;
    const one = Math.round((1 - Math.exp(-lam)) * 100);
    const two = Math.round((1 - Math.exp(-lam) * (1 + lam)) * 100);
    await expect(row.getByTestId("captain-return")).toHaveText(`${one}% chance of a goal or assist · ${two}% of two or more combined`);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
