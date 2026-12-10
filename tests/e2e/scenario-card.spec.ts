import { test, expect } from "@playwright/test";

/* A transfer scenario card says what its big number is: projected points, over how many gameweeks. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
});

test("the scenario card labels its points, and names the window when it spans several gameweeks", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=scenarios");
  await page.getByRole("tab", { name: /^Scenarios$/ }).click();
  const first = page.getByTestId("scenario-points").first();
  await expect(first).toHaveText(/^\d+\.\d\s*proj pts$/);
  const three = page.getByRole("button", { name: /^3 GW$/ }).or(page.getByRole("radio", { name: /^3 GW$/ })).or(page.getByRole("tab", { name: /^3 GW$/ }));
  await three.first().click();
  await expect(page.getByTestId("scenario-points").first()).toHaveText(/^\d+\.\d\s*proj pts · 3 GW$/);
});
