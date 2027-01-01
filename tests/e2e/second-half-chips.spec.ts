import { test, expect, type Page } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* The chips that open at GW20 run to GW38, far past the forecast: they are held until a week stands out
 * (src/lib/chipPlan.ts), and the tab says so once the deadline its advice was for has gone. */

const DIR = join(__dirname, "..", "..", "data", "forecast");
const latest = () => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  return JSON.parse(readFileSync(join(DIR, f), "utf8"));
};

/** The newest forecast with four fresh chips running well past it, and flat weeks for all of them. */
function fresh() {
  const fc = latest();
  const gw = fc.targetGameweek;
  fc.chips = ["wildcard", "freehit", "bboost", "3xc"].map((name) => ({
    name, used: false, availableNow: true, expiresGw: gw + 18, window: { start: gw, stop: gw + 18 },
  }));
  for (const w of fc.upcoming) for (const p of w.players) p.projectedPoints = p.id === w.captainId ? 7 : 3;
  fc.scenarios.plan = null;
  fc.scenarios.freeHitWeeks = fc.upcoming.map((w: { gameweek: number }) => ({ gameweek: w.gameweek, freeHitPoints: 64, keepPoints: 60, gain: 4 }));
  return fc;
}

async function open(page: Page, fc: unknown, tab: string, at = beforeDeadline()) {
  await page.clock.install({ time: at });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/forecast*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...(fc as object), teamName: "Guest FC" }) }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/?team=999444&tab=${tab}`);
  if (tab === "squad") await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
}

test("new chips with only ordinary weeks ahead: hold, and no Chips row at a glance", async ({ page }) => {
  await open(page, fresh(), "scenarios");
  const card = page.getByTestId("chip-timing");
  await expect(card.getByText("Hold", { exact: true })).toHaveCount(2);
  await expect(card).toContainText("No standout week yet");
  await expect(page.getByTestId("scenarios-chip-now")).toHaveCount(0);
  await page.goto("/?team=999444&tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
  await expect(page.getByTestId("next-digest")).toBeVisible();
  await expect(page.getByTestId("digest-chips")).toHaveCount(0);
});

test("a double gameweek two weeks out puts the Triple Captain at a glance and on its card", async ({ page }) => {
  const fc = fresh();
  const week = fc.upcoming[2];
  week.players.find((p: { id: number }) => p.id === week.captainId).projectedPoints = 12.5;
  await open(page, fc, "squad");
  await expect(page.getByTestId("digest-chips")).toContainText(`Triple Captain GW${week.gameweek} (+12.5`);
  await page.getByTestId("digest-chips").click();
  const card = page.getByTestId("chip-timing");
  await expect(card.getByText(`GW${week.gameweek}`, { exact: true }).first()).toBeVisible();
  await expect(card.getByText("Hold", { exact: true })).toHaveCount(1); // Bench Boost
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("once the deadline passes, Scenarios says its advice was for the locked week", async ({ page }) => {
  const fc = fresh();
  await open(page, fc, "scenarios", Date.parse(fc.deadlineTime) + 3_600_000);
  await expect(page.getByTestId("scenarios-locked")).toContainText(`GW${fc.targetGameweek} has locked.`);
  await expect(page.getByTestId("scenarios-chip-now")).toHaveCount(0);
});
