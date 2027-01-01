import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/* A returning guest's last forecast is saved on the phone (Cache Storage). It shows first, and stays up
 * with a note when FPL refuses the refresh. */

let pageErrors: string[] = [];
test.beforeEach(async ({ context, page }) => {
  pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await context.clearCookies();
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
});
test.afterEach(() => {
  expect(pageErrors, "no uncaught page errors").toEqual([]);
});

function guestForecast() {
  const dir = join(__dirname, "..", "..", "data", "forecast");
  const latest = readdirSync(dir)
    .map((f) => /^gw(\d+)\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(b[1]) - Number(a[1]))[0][0];
  const f = JSON.parse(readFileSync(join(dir, latest), "utf8"));
  return { ...f, teamName: "Cached FC", managerName: "Cass Cache" };
}

test("a guest's saved forecast stays on screen, with a note, when FPL refuses on the next visit", async ({ page }) => {
  let answer: "ok" | "refused" = "ok";
  await page.route("**/api/forecast*", (route) =>
    answer === "ok"
      ? route.fulfill({ contentType: "application/json", body: JSON.stringify(guestForecast()) })
      : route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "forbidden" }) }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?team=999111");
  await expect(page.getByTestId("team-bar")).toContainText("Cached FC");
  // the copy is written after the page shows the squad: wait for it
  await expect
    .poll(() => page.evaluate(async () => !!(await (await caches.open("gafferfpl-guest-forecast-v1")).match("/__guest-forecast/999111"))))
    .toBe(true);

  answer = "refused";
  await page.reload();
  await expect(page.getByTestId("team-bar")).toContainText("Cached FC");
  const note = page.getByTestId("saved-forecast-note");
  await expect(note).toContainText(/Showing your forecast from \w{3} \d{2}:\d{2}\. FPL isn't answering right now\./);
  await expect(page.getByRole("heading", { name: "Enter your FPL team ID" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("with nothing saved, a refusal still shows the team ID screen and its error", async ({ page }) => {
  await page.route("**/api/forecast*", (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "forbidden" }) }));
  await page.goto("/?team=999222");
  await expect(page.getByRole("heading", { name: "Enter your FPL team ID" })).toBeVisible();
  await expect(page.getByTestId("saved-forecast-note")).toHaveCount(0);
});

test("Forget this team clears the saved copy", async ({ page }) => {
  await page.route("**/api/forecast*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(guestForecast()) }));
  await page.goto("/?team=999333");
  await expect(page.getByTestId("team-bar")).toContainText("Cached FC");
  const saved = () => page.evaluate(async () => !!(await (await caches.open("gafferfpl-guest-forecast-v1")).match("/__guest-forecast/999333")));
  await expect.poll(saved).toBe(true);
  await page.getByRole("button", { name: "Team options" }).click();
  await page.getByRole("menuitem", { name: "Change team" }).click();
  await page.getByTestId("team-bar").getByRole("button", { name: "Forget this team" }).click();
  await expect(page.getByRole("heading", { name: "Enter your FPL team ID" })).toBeVisible();
  await expect.poll(saved).toBe(false);
});

test("a saved team with a slow forecast shows a loading screen, never the team ID screen", async ({ page, context }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "999444", url: `http://localhost:${process.env.PW_PORT ?? 3123}` }]);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/api/forecast*", async (route) => {
    await gate;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(guestForecast()) });
  });
  const heading = page.getByRole("heading", { name: "Enter your FPL team ID" });
  await page.goto("/");
  await expect(page.getByTestId("team-loading")).toContainText("Loading team 999444…");
  await expect(page.getByTestId("team-loading")).toContainText("Building your forecast"); // the slow-load note, after ~3s
  await expect(heading).toHaveCount(0);
  release();
  await expect(page.getByTestId("team-bar")).toContainText("Cached FC");
  await expect(heading).toHaveCount(0);
});

test("a saved team that fails to load ends on the team ID screen with the error", async ({ page, context }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "999555", url: `http://localhost:${process.env.PW_PORT ?? 3123}` }]);
  await page.route("**/api/forecast*", (route) => route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "bad" }) }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Enter your FPL team ID" })).toBeVisible();
  await expect(page.getByText("Couldn't get your forecast from FPL just now")).toBeVisible();
});

test("with nothing saved the team ID screen appears", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Enter your FPL team ID" })).toBeVisible();
});

test("a refused refresh shows up in the problem report", async ({ page, context }) => {
  const origin = `http://localhost:${process.env.PW_PORT ?? 3123}`;
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  let answer: "ok" | "refused" = "ok";
  await page.route("**/api/forecast*", (route) =>
    answer === "ok"
      ? route.fulfill({ contentType: "application/json", body: JSON.stringify(guestForecast()) })
      : route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "FPL refused", fplRefused: true }) }),
  );
  await page.goto("/?team=999333");
  await expect(page.getByTestId("team-bar")).toContainText("Cached FC");
  await expect
    .poll(() => page.evaluate(async () => !!(await (await caches.open("gafferfpl-guest-forecast-v1")).match("/__guest-forecast/999333"))))
    .toBe(true);
  answer = "refused";
  await page.reload();
  await expect(page.getByTestId("saved-forecast-note")).toBeVisible();
  await page.getByRole("button", { name: "Team options" }).click();
  await page.getByRole("menuitem", { name: "Report a problem" }).click();
  await expect(page.getByRole("banner").getByRole("status")).toHaveText("Details copied");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("Recent errors (newest first, SGT):");
  expect(text).toMatch(/forecast: .*FPL is refusing requests/);
});

test("someone who opens another team's link gets to the team ID screen in one tap, and back to a saved team", async ({ page, context }) => {
  await page.route("**/api/forecast*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(guestForecast()) }));
  await page.goto("/?team=999333");
  await page.getByRole("button", { name: "See my team" }).click();
  await expect(page.getByRole("heading", { name: "Enter your FPL team ID" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("team")).toBeNull();

  await context.addCookies([{ name: "fpl_team_id", value: "999444", url: `http://localhost:${process.env.PW_PORT ?? 3123}` }]);
  await page.goto("/?team=999333");
  await page.getByRole("button", { name: "Back to my team" }).click();
  await expect(page.getByRole("button", { name: "Back to my team" })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("team")).toBe("999444");
});

test("a pasted league link says what is wrong instead of opening a stranger's team", async ({ page }) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "FPL team ID" });
  await input.fill("https://fantasy.premierleague.com/leagues/12345/standings/c");
  await expect(input).toHaveValue("");
  await expect(page.getByText("That link has no team ID in it")).toBeVisible();
  await expect(page.getByRole("button", { name: "View squad" })).toBeDisabled();
});

test("Change team can be cancelled without losing the team", async ({ page }) => {
  await page.route("**/api/forecast*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(guestForecast()) }));
  await page.goto("/?team=999333");
  await page.getByRole("button", { name: "Team options" }).click();
  await page.getByRole("menuitem", { name: "Change team" }).click();
  await page.getByTestId("team-bar").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("team-bar").getByRole("textbox")).toHaveCount(0);
  await expect(page.getByText("Cached FC").first()).toBeVisible();
});
