import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* Popular players you don't own are listed once. While "Vs the field" is up they live there (its
 * "Exposed to" list follows the chosen group), and "Still to play" keeps only your own lines; with no
 * comparison groups, "Still to play" lists them by plain ownership as before.
 * (fixtures/live-eo-threats.json: live-eo plus a fifth candidate and top-1k EO.) */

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

test("with the Vs the field card up, Still to play keeps your own lines and drops the duplicates, for every group", async ({ page }) => {
  await open(page);
  const card = page.getByTestId("vs-field");
  const stp = page.getByTestId("rank-threats");
  await expect(card.locator("[data-testid=vs-threat]:visible").first()).toBeVisible();
  await expect(missing(page)).toHaveCount(0);
  await expect(stp.locator("li[data-kind=yours]").first()).toBeVisible();
  // with nothing to warn about it is just "Still to play", one line in the mono title face
  await expect(stp.getByRole("heading")).toHaveText("Still to play");
  await card.getByRole("button", { name: "Overall" }).click();
  await expect(missing(page)).toHaveCount(0);
  // the card sits above the safety-score method note, right under the score
  const vsTop = (await card.boundingBox())!.y;
  const noteTop = (await page.getByText(/How (are the safety score and rank|is the safety score) worked out\?/).boundingBox())!.y;
  expect(vsTop).toBeLessThan(noteTop);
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
  const card = page.getByTestId("vs-field");
  await card.getByRole("button", { name: "Overall" }).click();
  await expect(card.getByRole("button", { name: "Overall" })).toHaveAttribute("aria-pressed", "true");
  const s = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  expect(s.w).toBeLessThanOrEqual(s.c);
});
