import { test, expect, type Locator } from "@playwright/test";
import { openFold } from "./folds";

/* Collapsed rows on the Scenarios tab ("Pin players", "Log a transfer") are just their 44 px button plus
 * the panel border, like "Team fixtures": the padding belongs to the body, which is hidden until opened. */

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

for (const [name, body] of [
  ["Pin players", "#force-lock-body"],
  ["Log a transfer", "#transfer-form-body"],
] as const) {
  test(`${name} is a single row when closed and keeps its padding when open`, async ({ page }) => {
    await page.goto("/?tab=scenarios");
    const button = page.getByRole("button", { name: new RegExp(`^${name}`) });
    await button.waitFor();
    const panel = button.locator("xpath=ancestor::div[contains(concat(' ', @class, ' '), ' panel ')][1]");
    const closed = (await panel.boundingBox())!;
    expect(closed.height).toBeGreaterThanOrEqual(44);
    expect(closed.height).toBeLessThanOrEqual(50);
    await button.click();
    await expect(page.locator(body)).toBeVisible();
    // open: the body's last line does not touch the panel's bottom edge
    const pad = await page.locator(body).evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
    expect(pad).toBeGreaterThanOrEqual(12);
  });
}

test("a closed week inside the open multi-week plan keeps its arrow pointing right", async ({ page }) => {
  await page.goto("/?tab=scenarios");
  const plan = await openFold(page, "multi-week-plan");
  const turned = (l: Locator) => l.evaluate((el) => getComputedStyle(el).rotate);
  await expect.poll(() => turned(plan.locator("summary > span [aria-hidden]").first())).toBe("90deg");
  const week = plan.getByRole("button", { expanded: false }).first();
  expect(await turned(week.locator("[aria-hidden]").first())).toBe("none");
});
