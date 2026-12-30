import { test, expect } from "@playwright/test";
import { beforeDeadline } from "./beforeDeadline";

/* Team tab, since 11 Dec: Now is "how am I doing" (live, recap, season, history), Next is "what to
 * do" (the model's pitch first, then the closed cards behind it). */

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

test("Now holds the season and its history; Next opens on the answers, then the pitch", async ({ page }) => {
  await page.clock.install({ time: beforeDeadline() }); // At a glance shows only before the deadline
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  const now = page.locator("[data-team-half='now']");
  const next = page.locator("[data-team-half='next']");
  await expect(now.getByTestId("season-stats")).toHaveCount(1);
  await expect(now.getByTestId("history-scroller")).toHaveCount(1);
  await expect(next.getByTestId("season-stats")).toHaveCount(0);
  await expect(next.getByTestId("history-scroller")).toHaveCount(0);

  // in Next: the answers, the pitch, then the captain options closed
  const y = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!.y;
  const glance = next.getByTestId("next-digest");
  const bench = next.getByTestId("pitch-bench").first();
  const captain = next.getByTestId("captain-fold");
  await expect(glance).toBeVisible();
  expect(await y(glance)).toBeLessThan(await y(bench));
  expect(await y(bench)).toBeLessThan(await y(captain));
  await expect(captain).not.toHaveAttribute("open", "");
  // cut as clutter (Nat, 30 Dec): the page stays short
  await expect(next.getByText(/this week.s decisions|par calibration/i)).toHaveCount(0);
  await expect(next.getByTestId("rebuild")).toHaveCount(0);
});

test("switching to Now shows the rank chart scrolled to the latest week", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad"); // lands on Next: the chart mounted hidden, with no width
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Now/ }).click();
  const scroller = page.getByTestId("history-scroller");
  await scroller.scrollIntoViewIfNeeded();
  await expect
    .poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
    .toBeLessThanOrEqual(1);
});

test("the rank chart keeps the week you scrolled back to across a switch to Next and back", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=live");
  const scroller = page.getByTestId("history-scroller");
  await scroller.scrollIntoViewIfNeeded();
  await scroller.evaluate((el) => {
    el.scrollLeft = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  const group = page.getByRole("group", { name: "Now or next gameweek" });
  await group.getByRole("button", { name: /^Next/ }).click();
  // a browser that resets hidden scrollers (iOS Safari) would leave it like this
  await scroller.evaluate((el) => (el.scrollLeft = 0));
  await group.getByRole("button", { name: /^Now/ }).click();
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBe(0);
  // scrolled back to the latest week, it goes back to following the latest week
  await scroller.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    el.dispatchEvent(new Event("scroll"));
  });
  await group.getByRole("button", { name: /^Next/ }).click();
  await scroller.evaluate((el) => (el.scrollLeft = 0));
  await group.getByRole("button", { name: /^Now/ }).click();
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft)).toBeLessThanOrEqual(1);
});
