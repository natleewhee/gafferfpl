import { test, expect, type Page } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/* The stats added on 30 Nov: the season card, the player sheet's last-five and market sections, and the
 * every-team fixture table on the Scenarios tab. Read from the committed forecast (an older build may
 * not carry minutes, xP or the captain record yet; the surfaces must still render without them). */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

let pageErrors: string[] = [];
test.beforeEach(async ({ context, page }) => {
  pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
});
test.afterEach(() => {
  expect(pageErrors, "no uncaught page errors").toEqual([]);
});

function latestForecast() {
  const dir = join(__dirname, "..", "..", "data", "forecast");
  const latest = readdirSync(dir)
    .map((f) => /^gw(\d+)\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(b[1]) - Number(a[1]))[0][0];
  return JSON.parse(readFileSync(join(dir, latest), "utf8"));
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const width of [360, 390]) {
  test(`season card, player stats and team fixtures fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    // the season card sits in Now (results); the ticker in Next (decisions)
    await page.goto("/?tab=live");
    const season = page.getByTestId("season-stats");
    await expect(season).toBeVisible();
    await expect(season.getByTestId("season-average")).toContainText("pts");
    await expect(season.getByTestId("season-bench")).toContainText("pts");
    await expect(season.getByTestId("season-transfers")).toBeVisible();
    expect(await noSideScroll(page)).toBeLessThanOrEqual(0);

    await page.goto("/?tab=squad");

    const ticker = page.getByTestId("fixture-ticker");
    await ticker.locator("summary").click();
    await ticker.getByRole("button").first().click();
    const sheet = page.getByRole("dialog");
    const recent = sheet.getByTestId("recent-form");
    await expect(recent).toBeVisible();
    const toggle = recent.getByRole("button", { name: "Show the weeks" });
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await toggle.click();
    await expect(recent.getByRole("table")).toBeVisible();
    await expect(sheet.getByTestId("market")).toContainText("Price");
    expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");

    await page.goto("/?tab=scenarios");
    const teams = page.getByTestId("team-fixtures");
    await teams.locator("summary").click();
    await expect(teams.locator("[data-team]")).toHaveCount(20);
    await expect(teams.locator('[data-tag="easy"]')).toHaveCount(3);
    await expect(teams.locator('[data-tag="tough"]')).toHaveCount(3);
    expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  });
}

test("a guest sees the season card and the stats, but never the owner's armband record", async ({ page, context }) => {
  const fc = latestForecast();
  // even if a payload carried it, a guest's card must not show the owner's captain record
  fc.captainHistory = [{ gameweek: 1, captainId: 1, captain: "Owner Pick", captainPoints: 9, multiplier: 2, bestId: 1, best: "Owner Pick", bestPoints: 9 }];
  fc.squad.players[0].recentMinutes = [90, 90, 0, 90, 60].slice(-(fc.squad.players[0].recentPoints ?? []).length);
  await context.clearCookies();
  await page.clock.install({ time: Date.parse(fc.deadlineTime) - 5 * 3_600_000 });
  await page.route("**/api/forecast*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...fc, teamName: "Guest FC" }) }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?team=999111&tab=live");
  const season = page.getByTestId("season-stats");
  await expect(season).toBeVisible();
  await expect(season.getByTestId("season-captain")).toHaveCount(0);
  await expect(season).not.toContainText("Owner Pick");
  await page.goto("/?team=999111&tab=scenarios");
  await expect(page.getByTestId("team-fixtures")).toBeVisible();
});
