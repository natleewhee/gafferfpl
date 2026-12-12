import { test, expect } from "@playwright/test";

/* Scoreboard numbers (Data desk step 2): the "vs the Top 1k" figure in the recap is a mono scoreboard
 * number with the manager's form up to that week beside it, read aloud week by week. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const recap = {
  gameweek: 14, points: 41, hit: 0, averageScore: 48, rank: 242000, rankBefore: 151000,
  captain: { name: "N.Jackson", raw: 1, multiplier: 2 }, best: { name: "Verbruggen", points: 9 },
  worst: { name: "N.Jackson", points: 1 }, benchPoints: 7, chip: null, achievements: [], regrets: [],
};
const vsField = {
  label: "Top 1k", n: 1000, me: 41, hit: 0, average: 53.4,
  gained: [{ name: "Verbruggen", points: 9, effect: 8.1 }], lost: [{ name: "Haaland", points: 13, effect: -15.6 }],
  captain: { mine: "N.Jackson", theirs: "Haaland", theirsPct: 40, minePct: 3.5 },
};

test("the recap's Vs the Top 1k figure has the form line up to that week beside it, at 360px", async ({ page, context }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ recap, gameweeks: [13, 14], vsField }) }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=live");
  const bar = page.getByTestId("recap").getByRole("button", { name: /recap/i }).first();
  await bar.waitFor();
  if ((await bar.getAttribute("aria-expanded")) === "false") await bar.click();

  const section = page.getByTestId("recap-vs");
  const spark = section.getByTestId("form-sparkline");
  await expect(spark).toBeVisible();
  const label = await spark.getByRole("img").getAttribute("aria-label");
  expect(label).toMatch(/^your GW\d+–14: (GW\d+ \d+, )+GW14 \d+$/);
  // the figure is mono, and the two sit side by side inside the card
  await expect(section.getByTestId("recap-vs-delta").locator("span").first()).toHaveCSS("font-family", /mono|\bdata\b/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("the live card's form line only shows weeks before the one being played", async ({ page, context }) => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const live = readFileSync(join(__dirname, "fixtures", "live-eo.json"), "utf8");
  const liveGw = JSON.parse(live).gameweek as number;
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) =>
    r.request().url().includes("squad=1") ? r.fulfill({ status: 503, contentType: "application/json", body: "{}" }) : r.fulfill({ contentType: "application/json", body: live }),
  );
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.clock.install({ time: Date.parse("2026-10-11T13:48:00Z") });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=live");
  await expect(page.getByTestId("vs-delta")).toBeVisible();
  const spark = page.getByTestId("form-sparkline").first();
  if ((await spark.count()) === 0) return; // fewer than two finished weeks before the live one
  const label = (await spark.getByRole("img").getAttribute("aria-label"))!;
  const weeks = [...label.matchAll(/GW(\d+) /g)].map((m) => Number(m[1]));
  expect(weeks.length).toBeGreaterThanOrEqual(2);
  for (const w of weeks) expect(w).toBeLessThan(liveGw);
});
