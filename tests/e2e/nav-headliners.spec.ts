import { test, expect, type Page } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chipPlan } from "../../src/lib/chipPlan";
import type { Forecast } from "../../src/lib/snapshots";
import { beforeDeadline } from "./beforeDeadline";

/* Navigation and headlines (Nat, 28 Dec): the tab bar stays reachable when scrolled, section bars
 * on the two long screens, digest rows that open the right tab, a deadline word that follows the
 * SGT calendar, and a chip planned for this week leading the headlines. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");
const fc = (() => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  return JSON.parse(readFileSync(join(DIR, f), "utf8")) as Forecast;
})();

async function open(page: Page, context: import("@playwright/test").BrowserContext, half: "Now" | "Next" | null, tab = "squad", at = beforeDeadline()) {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: at });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`/?tab=${tab}`);
  if (half) await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: new RegExp(`^${half}`) }).click();
}

// the bottom of the stuck stack: header, then each sticky bar that starts where the one above ends
const stickyBottom = (page: Page) =>
  page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>("header, [data-sticky]")]
      .filter((e) => e.offsetParent && !e.closest("[inert], [hidden]") && getComputedStyle(e).position === "sticky")
      .map((e) => e.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    let bottom = 0;
    for (const r of els) if (r.top <= bottom + 1) bottom = Math.max(bottom, r.bottom);
    return bottom;
  });

test("scrolled down, the tab bar sits under the header instead of behind it", async ({ page, context }) => {
  await open(page, context, "Next");
  await page.evaluate(() => window.scrollTo(0, 2000));
  await page.waitForTimeout(200);
  const header = await page.locator("header").boundingBox();
  const tabs = await page.getByRole("tablist", { name: "Main tabs" }).boundingBox();
  expect(tabs!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1);
  await page.getByRole("tab", { name: "Scenarios" }).click();
  await expect(page.getByRole("tab", { name: "Scenarios" })).toHaveAttribute("aria-selected", "true");
});

test("the Next half's section bar jumps to each section and marks where you are", async ({ page, context }) => {
  await open(page, context, "Next");
  const bar = page.getByRole("navigation", { name: "Next gameweek sections" });
  await expect(bar).toBeVisible();
  for (const label of ["Glance", "Pitch", "Vs Top 1k", "Decisions", "Fixtures"]) await expect(bar.getByRole("button", { name: label })).toBeVisible();
  const box = await bar.getByRole("button", { name: "Decisions" }).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await bar.getByRole("button", { name: "Decisions" }).click();
  // the section's panel lands just under the sticky stack: its title is readable, not under the bar
  const panel = page.getByTestId("decisions").locator("xpath=ancestor-or-self::*[contains(concat(' ', normalize-space(@class), ' '), ' panel ')][1]");
  await expect(async () => {
    const top = (await panel.boundingBox())!.y;
    const stuck = await stickyBottom(page);
    expect(top).toBeGreaterThanOrEqual(stuck - 2);
    expect(top).toBeLessThan(stuck + 30);
  }).toPass();
  await expect(bar.getByRole("button", { name: "Decisions" })).toHaveAttribute("aria-current", "location");
  // the bar is still there to go back up
  await bar.getByRole("button", { name: "Glance" }).click();
  await expect(async () => expect((await page.getByTestId("next-digest").boundingBox())!.y).toBeGreaterThanOrEqual((await stickyBottom(page)) - 2)).toPass();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("the Scenarios section bar reaches the chip timing card", async ({ page, context }) => {
  await open(page, context, null, "scenarios");
  const bar = page.getByRole("navigation", { name: "Scenarios sections" });
  await bar.getByRole("button", { name: "Chips" }).click();
  await expect(async () => {
    const top = (await page.getByTestId("chip-timing").boundingBox())!.y;
    expect(top).toBeGreaterThanOrEqual((await stickyBottom(page)) - 2);
    expect(top).toBeLessThan(400);
  }).toPass();
});

test("the digest's Transfer and Chips rows open the Scenarios tab at the right card", async ({ page, context }) => {
  await open(page, context, "Next");
  await page.getByTestId("digest-transfer").click();
  await expect(page.getByRole("tab", { name: "Scenarios" })).toHaveAttribute("aria-selected", "true");
  // lands with the transfer scenarios just under the sticky stack, not wherever the tab was left
  await expect(async () => {
    const top = (await page.getByTestId("scenarios-top").boundingBox())!.y;
    const stuck = await stickyBottom(page);
    expect(top).toBeGreaterThanOrEqual(stuck - 2);
    expect(top).toBeLessThan(stuck + 30);
  }).toPass();
  const chips = chipPlan({ ...fc, squadPlayers: fc.squad.players });
  test.skip(chips.length === 0, "no Chips row this week");
  await page.getByRole("tab", { name: "Team" }).click();
  await page.getByTestId("digest-chips").click();
  await expect(page.getByRole("tab", { name: "Scenarios" })).toHaveAttribute("aria-selected", "true");
  await expect(async () => {
    const top = (await page.getByTestId("chip-timing").boundingBox())!.y;
    expect(top).toBeGreaterThanOrEqual((await stickyBottom(page)) - 2);
    expect(top).toBeLessThan(400);
  }).toPass();
});

test("the deadline word follows the SGT calendar, not just the hours left", async ({ page, context }) => {
  // clock times set on the SGT calendar around the fixture's deadline, with the words written out
  // (not recomputed with the function under test)
  const deadline = Date.parse(fc.deadlineTime!);
  const SG = 8 * 3_600_000;
  const dayStart = Math.floor((deadline + SG) / 86_400_000) * 86_400_000 - SG; // 00:00 SGT, deadline day
  const cases: [number, string][] = [[dayStart - 15 * 3_600_000, "tomorrow"]]; // 09:00 the day before
  if (dayStart + 60_000 < deadline - 3 * 3_600_000) cases.push([dayStart + 60_000, "today"]); // 00:01 that day
  for (const [at, word] of cases) {
    await open(page, context, null, "squad", at);
    await expect(page.getByTestId("deadline-word")).toHaveText(word);
    await context.clearCookies();
    await page.close();
    page = await context.newPage();
  }
});

test("a chip planned for this deadline leads the digest and the Scenarios tab", async ({ page, context }) => {
  const now = chipPlan({ ...fc, squadPlayers: fc.squad.players }).filter((a) => a.gameweek === fc.targetGameweek);
  test.skip(now.length === 0, "no chip planned for this deadline");
  await open(page, context, "Next");
  if (now.some((a) => a.chip === "freehit"))
    await expect(page.getByTestId("digest-fh-now")).toContainText(
      `Free Hit this week · +${now.find((a) => a.chip === "freehit")!.gain.toFixed(1)} ${now.find((a) => a.chip === "freehit")!.note ?? "over your best free-transfer plan"}`,
    );
  if (now.some((a) => a.chip === "3xc")) await expect(page.getByTestId("digest-tc-now")).toContainText("Triple Captain this week");
  await page.getByRole("tab", { name: "Scenarios" }).click();
  await expect(page.getByTestId("scenarios-chip-now")).toContainText(`This week: ${now.map((a) => a.label).join(" + ")}`);
});
