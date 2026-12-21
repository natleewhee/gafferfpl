import { test, expect } from "@playwright/test";

/* The page ships the owner's forecast without its player pool (84% of the forecast) and AppShell fetches
 * it from /api/pool after the first paint. The pool-fed views (Team fixtures on Scenarios) still appear,
 * and a failed pool request leaves the app working. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("fpl-pitch-view", "2d");
    } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
});

test("the page arrives without the pool, then the pool-fed views fill in", async ({ page, request }) => {
  // the HTML is a fraction of what it was (the pool alone was ~650k characters)
  const html = await (await request.get("/?tab=scenarios")).text();
  expect(html.length).toBeLessThan(500_000);

  const pool = await (await request.get("/api/pool")).json();
  expect(pool.pool.length).toBeGreaterThan(100);
  expect(typeof pool.gameweek).toBe("number");

  const asked = page.waitForRequest((r) => r.url().endsWith("/api/pool"));
  await page.goto("/?tab=scenarios");
  await asked;
  await expect(page.getByTestId("team-fixtures")).toBeVisible();
});

test("if /api/pool fails twice the app still works, just without the pool-fed views", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/pool", (r) => {
    calls += 1;
    return r.fulfill({ status: 503, contentType: "application/json", body: "{}" });
  });
  await page.goto("/?tab=scenarios");
  await expect(page.getByTestId("team-bar")).toBeVisible();
  await expect.poll(() => calls, { timeout: 10_000 }).toBe(2); // one retry, then it stops
  await expect(page.getByTestId("team-fixtures")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Log a transfer/ })).toBeVisible();
});

test("a pool from a different build (another generatedAt) is asked for, then ignored", async ({ page }) => {
  let asked = 0;
  await page.route("**/api/pool", (r) => {
    asked += 1;
    return r.fulfill({ contentType: "application/json", body: JSON.stringify({ gameweek: 15, generatedAt: "1999-01-01T00:00:00Z", pool: [{ id: 1 }] }) });
  });
  await page.goto("/?tab=scenarios");
  await expect(page.getByTestId("team-bar")).toBeVisible();
  await expect.poll(() => asked).toBe(1);
  await page.waitForTimeout(500);
  await expect(page.getByTestId("team-fixtures")).toHaveCount(0);
});

test("saved transfers show applied before the full pool arrives, and the Replace sheet waits for it", async ({ page, request }) => {
  // the committed overrides file holds the transfer to check; skip if a nightly rebuild has cleared it
  const pool = (await (await request.get("/api/pool")).json()).pool as { id: number; webName: string }[];
  const fs = await import("node:fs");
  const file = JSON.parse(fs.readFileSync("data/overrides/transfers.json", "utf8")) as { basedOnGw: number; transfers: { in: number; out: number }[] };
  const t = file.transfers[0];
  test.skip(!t, "no saved transfer in the committed data");
  // the app applies saved transfers only to the forecast they were made against (AppShell: basedOnGw
  // === basedOnGameweek); once the forecast moves on, the committed one is shown nowhere (from GW17)
  const forecasts = fs.readdirSync("data/forecast").filter((f) => /^gw\d+\.json$/.test(f)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5)));
  const latest = JSON.parse(fs.readFileSync(`data/forecast/${forecasts.at(-1)}`, "utf8")) as { basedOnGameweek: number };
  test.skip(file.basedOnGw !== latest.basedOnGameweek, `the committed saved transfer is for GW${file.basedOnGw + 1}, the forecast has moved on`);
  const inName = pool.find((p) => p.id === t.in)?.webName;
  const outName = pool.find((p) => p.id === t.out)?.webName;
  test.skip(!inName || !outName, "saved transfer players not in this pool");

  // hold the pool back so we see the first paint
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/pool", async (r) => {
    await held;
    return r.fallback();
  });
  await page.goto("/?tab=squad");
  // the Squad pitch's player buttons are named "<web name>: <xP> xP…"
  const squad = page.locator(".panel", { has: page.getByText(/MODEL · GW/) }).first();
  await expect(squad.getByRole("button", { name: new RegExp(`^${inName}:`) })).toBeVisible();
  await expect(squad.getByRole("button", { name: new RegExp(`^${outName}:`) })).toHaveCount(0);
  // the Replace sheet does not list a partial pool meanwhile
  await squad.getByRole("button", { name: new RegExp(`^${inName}:`) }).click();
  const sheet = page.getByRole("dialog");
  const replace = sheet.getByRole("button", { name: /^Replace / });
  if (await replace.count()) {
    await replace.click();
    await expect(page.getByText("Loading the player list…")).toBeVisible();
  }
  release();
  await expect(page.getByText("Loading the player list…")).toHaveCount(0);
});
