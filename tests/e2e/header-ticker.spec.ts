import { test, expect } from "@playwright/test";

/* The header's data bar: gameweek, overall rank with its last-week change, season points, on one line. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test("the header shows GW, rank with a coloured change, and season points on one line at 360px", async ({ page, context }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  const ticker = page.getByTestId("header-ticker");
  await expect(ticker).toContainText(/^GW\d+·\d+(\.\d)?[kM]?.*·\d+ pts$/);
  // one line, inside the header beside the menu button
  const box = (await ticker.boundingBox())!;
  const lh = await ticker.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 16);
  expect(box.height).toBeLessThanOrEqual(lh * 1.5);
  const menu = (await page.getByRole("banner").getByRole("button").last().boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(menu.x);
  // a change, when shown, carries the up/down tone colour
  const change = ticker.locator("[data-tone]");
  if (await change.count()) await expect(change).toHaveAttribute("data-tone", /^(up|down)$/);
});
