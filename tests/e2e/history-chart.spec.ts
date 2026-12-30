import { test, expect } from "@playwright/test";

/* The History card's rank chart: a summary line above it, the chart opening on the latest gameweeks, and
 * the rank line kept clear of the points and GW labels. The log scale itself is unit-tested
 * (tests/unit/rankChart.test.ts); this reads the committed forecast's history, whatever its numbers are. */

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

for (const width of [360, 390]) {
  test(`rank summary, latest weeks in view and a line clear of the labels at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/?tab=live"); // History sits in Now (results), since 11 Dec
    const summary = page.getByTestId("rank-summary");
    await summary.scrollIntoViewIfNeeded();
    await expect(summary).toContainText(/\d+(k|M)? overall/);

    // the chart opens scrolled to its end
    const scroller = page.getByTestId("history-scroller");
    await expect
      .poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
      .toBeLessThanOrEqual(1);

    // every rank point sits between the labels (22..88 in the chart's 112 px box)
    const ys = await scroller.locator("svg circle").evaluateAll((cs) => cs.map((c) => Number(c.getAttribute("cy"))));
    if (ys.length >= 2) {
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(22);
      expect(Math.max(...ys)).toBeLessThanOrEqual(88);
    }

    // no sideways scroll on the page itself
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
