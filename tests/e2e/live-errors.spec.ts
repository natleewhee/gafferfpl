import { test, expect, type Page } from "@playwright/test";

/* When /api/live or /api/recap fail, the screen says so in plain words: no FPL paths, no arrows,
 * no status codes. The routes' error bodies below are what the real routes send. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

const RAW = /\/entry\/|->|\b(403|404|429|500|502|503)\b|HTTP/;

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/resources.premierleague.com/**", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/recap*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
});

async function openLive(page: Page) {
  await page.goto("/?tab=live");
  await page.getByRole("tab", { name: /^Team$/ }).click();
  await page.waitForTimeout(700);
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Now/ }).click();
}

test("a refused live call reads in plain words, with no path or status code", async ({ page }) => {
  await page.route("**/api/live*", (route) =>
    route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({ error: "FPL /entry/1168513/event/12/picks/ -> 403", code: "fpl_refused" }),
    }),
  );
  await openLive(page);
  const box = page.getByTestId("live-failed");
  await expect(box).toBeVisible();
  await expect(box).toContainText("turning requests away");
  expect(await box.innerText()).not.toMatch(RAW);
  expect(await page.locator("body").innerText()).not.toMatch(/\/entry\/|->/);
});

test("no committed forecast reads as 'not ready yet'", async ({ page }) => {
  await page.route("**/api/live*", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "no committed forecast snapshot on disk", code: "no_snapshot" }),
    }),
  );
  await openLive(page);
  const box = page.getByTestId("live-failed");
  await expect(box).toContainText("isn't ready yet");
  expect(await box.innerText()).not.toMatch(RAW);
});

test("an unrecognised answer, not JSON at all, gets a generic plain message", async ({ page }) => {
  await page.route("**/api/live*", (route) =>
    route.fulfill({ status: 400, contentType: "text/html", body: "<html>Bad request</html>" }),
  );
  await openLive(page);
  const box = page.getByTestId("live-failed");
  await expect(box).toContainText("Something went wrong");
  expect(await box.innerText()).not.toMatch(RAW);
});

test("a recap week that fails to load says so in plain words", async ({ page }) => {
  await page.route("**/api/live*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (route) => {
    if (route.request().url().includes("gw=")) {
      return route.fulfill({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ error: "FPL /entry/1168513/event/3/picks/ -> 404", code: "no_picks" }),
      });
    }
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        recap: {
          gameweek: 6, points: 56, hit: 0, averageScore: 58, rank: 90000, rankBefore: 120000,
          captain: { name: "Saka", raw: 2, multiplier: 2 },
          best: { name: "Verbruggen", points: 9, code: null, team: "BHA" },
          worst: { name: "Hall", points: 0 }, benchPoints: 11, chip: null, achievements: [], regrets: [],
        },
        gameweeks: [1, 2, 3, 4, 5, 6],
      }),
    });
  });
  await openLive(page);
  const recap = page.getByTestId("recap");
  const bar = recap.getByRole("button", { name: /recap/i }).first();
  await bar.waitFor();
  if ((await bar.getAttribute("aria-expanded")) === "false") await bar.click();
  await recap.getByRole("button", { name: "GW3", exact: true }).click();
  await expect(recap).toContainText("no picks for this team yet");
  expect(await recap.innerText()).not.toMatch(RAW);
});

test("the problem report lists the live failure, and sends nothing", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  await page.route("**/api/live*", (route) =>
    route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({ error: "FPL /entry/1168513/event/12/picks/ -> 403", code: "fpl_refused" }),
    }),
  );
  await openLive(page);
  await expect(page.getByTestId("live-failed")).toBeVisible();
  const sent: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET") sent.push(r.url()); });
  await page.getByRole("button", { name: "Team options" }).click();
  await page.getByRole("menuitem", { name: "Report a problem" }).click();
  await expect(page.getByRole("banner").getByRole("status")).toHaveText("Details copied");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("Recent errors (newest first, SGT):");
  expect(text).toMatch(/- \d+ \w{3} \d\d:\d\d live: fpl_refused: FPL \/entry\/1168513\/event\/12\/picks\/ -> 403/);
  expect(sent).toEqual([]);
});
