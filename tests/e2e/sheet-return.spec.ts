import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* The player sheet shows the goal-or-assist chance for any player (Nat, 22 Dec: stats and decisions),
 * recomputed from his breakdown components. Opened from the fixture ticker, for every outfield starter. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");
const GOAL: Record<string, number> = { GKP: 6, DEF: 6, MID: 5, FWD: 4 };

test("each player's sheet gives his chance of a goal or assist this gameweek", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8"));
  type P = { id: number; webName: string; position: string; breakdown: { components?: { goals: number; assists: number } } };
  const players = (fc.squad.players as P[]).filter((p) => p.position !== "GKP" && fc.squad.startingXi.includes(p.id) && p.breakdown.components);
  expect(players.length).toBeGreaterThan(5);

  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
  const ticker = page.getByTestId("fixture-ticker");
  await ticker.locator("summary").click();
  for (const p of players) {
    const c = p.breakdown.components!;
    const lam = Math.max(0, c.goals) / GOAL[p.position] + Math.max(0, c.assists) / 3;
    const one = Math.round((1 - Math.exp(-lam)) * 100);
    const two = Math.round((1 - Math.exp(-lam) * (1 + lam)) * 100);
    await ticker.getByRole("button", { name: `${p.webName}, show breakdown` }).click();
    const line = page.getByRole("dialog").getByTestId("sheet-return");
    if (1 - Math.exp(-lam) < 0.01) await expect(line).toHaveCount(0);
    else await expect(line).toContainText(`${one}% chance of a goal or assist this GW · ${two}% two or more (goals + assists)`);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});
