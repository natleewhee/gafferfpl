import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* The week digest gives the captain's goal-or-assist chance (Nat, 22 Dec: stats and decisions),
 * recomputed from the forecast the same way as the captain shortlist. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");
const GOAL: Record<number, number> = { 1: 6, 2: 6, 3: 5, 4: 4 };

test("the digest gives the captain's chance of a goal or assist", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8"));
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
