import { test, expect, type Page } from "@playwright/test";

/* "Vs the Top 1k" in the gameweek recap: between gameweeks the live tracker (and its Vs the field card)
 * is gone, so the recap carries the comparison for the finished week. Mocked /api/recap. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

const recap = {
  gameweek: 14, points: 41, hit: 0, averageScore: 48, rank: 242000, rankBefore: 151000,
  captain: { name: "N.Jackson", raw: 1, multiplier: 2 }, best: { name: "Verbruggen", points: 9 },
  worst: { name: "N.Jackson", points: 1 }, benchPoints: 7, chip: null, achievements: [], regrets: [],
};
const vsField = {
  label: "Top 1k", n: 1000, me: 41, hit: 0, average: 53.4,
  gained: [{ name: "Verbruggen", points: 9, effect: 8.1 }, { name: "Mbeumo", points: 6, effect: 3.6 }],
  lost: [
    { name: "Haaland", points: 13, effect: -15.6 },
    { name: "Alexander-Arnold", points: 8, effect: -4.2 },
    { name: "Salah", points: 5, effect: -2.5 },
  ],
  captain: { mine: "N.Jackson", theirs: "Haaland", theirsPct: 40, minePct: 3.5 },
};

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  // between gameweeks: no live tracker
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
});

async function mockRecap(page: Page, withVs: boolean) {
  await page.route("**/api/recap*", (r) =>
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ recap, gameweeks: [13, 14], ...(withVs ? { vsField } : {}) }) }),
  );
}

async function openRecap(page: Page) {
  await page.goto("/?tab=live");
  const bar = page.getByTestId("recap").getByRole("button", { name: /recap/i }).first();
  await bar.waitFor();
  if ((await bar.getAttribute("aria-expanded")) === "false") await bar.click();
}

for (const width of [360, 390]) {
  test(`the recap shows the gap, the captain call and who moved it at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockRecap(page, true);
    await openRecap(page);
    const vs = page.getByTestId("recap-vs");
    await vs.scrollIntoViewIfNeeded();
    await expect(vs.getByRole("heading", { name: "Vs the Top 1k" })).toBeVisible();
    await expect(vs.getByTestId("recap-vs-delta")).toHaveText(/−12\.4\s*pts behind the Top 1k average/);
    await expect(vs.getByTestId("recap-vs-line")).toHaveText("You 41 · Top 1k 53.4");
    await expect(vs.getByTestId("recap-vs-captain")).toHaveText("Top 1k captained Haaland (40%). You had N.Jackson (3.5%).");
    await expect(vs.getByTestId("recap-vs-gained")).toHaveText([/\+8\.1\s*Verbruggen\s*9/, /\+3\.6\s*Mbeumo\s*6/]);
    await expect(vs.getByTestId("recap-vs-lost")).toHaveText([/−15\.6\s*Haaland\s*13/, /−4\.2\s*Alexander-Arnold\s*8/, /−2\.5\s*Salah\s*5/]);
    // the two lists sit side by side, and nothing makes the page scroll sideways
    const g = (await vs.getByTestId("recap-vs-gained").first().boundingBox())!;
    const l = (await vs.getByTestId("recap-vs-lost").first().boundingBox())!;
    expect(Math.abs(g.y - l.y)).toBeLessThan(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("an older week with no snapshot shows the recap without the section", async ({ page }) => {
  await mockRecap(page, false);
  await openRecap(page);
  await expect(page.getByTestId("recap")).toContainText("GW14 recap");
  await expect(page.getByTestId("recap-vs")).toHaveCount(0);
});

test("a hit is named next to your score, so it squares with the recap's own points", async ({ page }) => {
  await page.route("**/api/recap*", (r) =>
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ recap: { ...recap, hit: 4 }, gameweeks: [13, 14], vsField: { ...vsField, me: 37, hit: 4 } }) }),
  );
  await openRecap(page);
  await expect(page.getByTestId("recap-vs-line")).toHaveText("You 37 (after a 4-pt hit) · Top 1k 53.4");
});
