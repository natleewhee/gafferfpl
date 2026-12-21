import { test, expect } from "@playwright/test";

/* The Now half at 360px (21 Dec audit): History rows keep each figure with its label, the model/
 * baseline badge never lands inside them, and the season tiles' labels sit on one line. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.addInitScript(() => {
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  // the Team tab may open on either half; these are on Now
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Now/ }).click();
});

test("History rows: no figure is split from its label, and the m/b badge stays outside them", async ({ page }) => {
  const rows = page.locator("#history-rows li");
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const parts = row.getByTestId("history-row-detail").locator(":scope > span.whitespace-nowrap");
    for (const box of await parts.evaluateAll((els) => els.map((e) => ({ t: e.textContent, rects: e.getClientRects().length })))) {
      expect(box.rects, `"${box.t}" on one line`).toBe(1);
    }
    const mvb = row.getByTestId("history-row-mvb");
    if (await mvb.count()) {
      const [d, m] = await Promise.all([row.getByTestId("history-row-detail").boundingBox(), mvb.boundingBox()]);
      expect(m!.x, "the badge sits to the right of the figures").toBeGreaterThanOrEqual(d!.x + d!.width - 1);
    }
  }
});

test("Your season: every tile label fits on one line", async ({ page }) => {
  const labels = page.locator("[data-testid^='season-'] .eyebrow");
  await expect(labels.first()).toBeVisible();
  for (const h of await labels.evaluateAll((els) => els.map((e) => ({ t: e.textContent, lines: Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight || "16")) })))) {
    expect(h.lines, `"${h.t}"`).toBeLessThanOrEqual(1);
  }
});
