import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* The "Still to play" card's popular players you don't own follow the group chosen in "Vs the field"
 * (fixtures/live-eo-threats.json: live-eo plus a fifth candidate and top-1k EO that orders them
 * differently from plain ownership). */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try { if (!localStorage.getItem("fpl-pitch-view")) localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/resources.premierleague.com/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>' }),
  );
  await page.route("**/api/recap*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/live*", (route) =>
    route.request().url().includes("squad=1")
      ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" })
      : route.fulfill({ contentType: "application/json", body: fixture("live-eo-threats.json") }),
  );
  await page.clock.install({ time: Date.parse("2026-10-11T13:48:00Z") });
});

async function open(page: Page) {
  await page.goto("/?tab=live");
  await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
}

const missing = (page: Page) => page.locator("[data-testid=rank-threats] li[data-kind=missing]");

test("switching the group re-orders the not-owned players and shows that group's figure", async ({ page }) => {
  await open(page);
  const card = page.getByTestId("vs-field");
  // Top 1k is the default: ranked by top-1k EO (Palmer 150, Foden 120, Rice 100; Isak's match is over)
  await expect(missing(page)).toHaveText([
    /150% of Top 1k count Palmer,/,
    /120% of Top 1k count Foden,/,
    /100% of Top 1k count Rice,/,
  ]);
  // Overall is ownership: Salah 70, Foden 30, Rice 20 (Palmer is not in the group, so his 9% ownership)
  await card.getByRole("button", { name: "Overall" }).click();
  await expect(missing(page)).toHaveText([
    /70% of Overall own Salah,/,
    /30% of Overall own Foden,/,
    /20% of Overall own Rice,/,
  ]);
  // and back, remembered across a reload
  await card.getByRole("button", { name: "Top 1k" }).click();
  await expect(missing(page).first()).toContainText("Palmer");
  await card.getByRole("button", { name: "Overall" }).click();
  await page.reload();
  await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
  await expect(missing(page).first()).toContainText("Salah");
});

test("with no comparison groups the list is plain ownership, as before", async ({ page }) => {
  const payload = JSON.parse(fixture("live-eo-threats.json"));
  delete payload.eoGroups;
  await page.route("**/api/live*", (route) =>
    route.request().url().includes("squad=1")
      ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" })
      : route.fulfill({ contentType: "application/json", body: JSON.stringify(payload) }),
  );
  await open(page);
  await expect(page.getByTestId("vs-field")).toHaveCount(0);
  await expect(missing(page)).toHaveText([/70% of managers own Salah,/, /30% of managers own Foden,/, /20% of managers own Rice,/]);
});

test("390px: no sideways scroll after switching group", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByTestId("vs-field").getByRole("button", { name: "Overall" }).click();
  await expect(missing(page).first()).toContainText("Salah");
  const s = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  expect(s.w).toBeLessThanOrEqual(s.c);
});
