import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* The live league feed and its banner: two polls a minute apart (Palmer scores, Isak assists) and two
 * mini-leagues. Palmer (7) is in my eleven; Isak (102) is not in my squad. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");

const group = (label: string, managers: { id: number; name: string; mult: Record<string, number> }[]) => {
  const eo: Record<string, number> = {};
  for (const m of managers) for (const [k, v] of Object.entries(m.mult)) eo[k] = (eo[k] ?? 0) + (100 * v) / managers.length;
  return { id: "league", label, gameweek: 6, n: managers.length, asOf: "2026-10-11T12:00:00Z", eo, managers, avgHit: 0 };
};
const LEAGUES: Record<string, ReturnType<typeof group>> = {
  "11": group("The Lads", [
    { id: 1, name: "Dan Smith", mult: { "7": 2 } },
    { id: 2, name: "Sam Lee", mult: {} },
    { id: 3, name: "Priya Rao", mult: { "102": 1 } },
    { id: 4, name: "Jo Park", mult: {} },
  ]),
  "22": group("Work league with quite a long name", [
    { id: 5, name: "Alex Kim", mult: { "102": 2 } },
    { id: 6, name: "Chris Tan", mult: {} },
  ]),
};
const LIST = [["The Lads", 11], ["Work league with quite a long name", 22], ["Family", 33], ["Uni", 44]].map(([leagueName, leagueId]) => ({ leagueName, leagueId }));

async function setup(page: Page) {
  const state = { poll: "live-eo.json", eoCalls: [] as string[] };
  await page.context().addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.addInitScript(() => {
    try { if (!localStorage.getItem("fpl-pitch-view")) localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  const json = (body: unknown) => ({ contentType: "application/json", body: typeof body === "string" ? body : JSON.stringify(body) });
  await page.route("**/resources.premierleague.com/**", (r) => r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>' }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, ...json("{}") }));
  await page.route("**/api/live*", (r) => r.fulfill(json(fixture(state.poll))));
  await page.route("**/api/league?*", (r) => r.fulfill(json({ gameweek: 6, generatedAt: "", leagues: LIST, league: null })));
  await page.route("**/api/league/eo*", (r) => {
    const id = new URL(r.request().url()).searchParams.get("leagueId")!;
    state.eoCalls.push(id);
    return r.fulfill(json({ leagueId: Number(id), group: LEAGUES[id] ?? group("Other", [{ id: 9, name: "Kit", mult: {} }]) }));
  });
  await page.clock.install({ time: Date.parse("2026-10-11T14:30:05Z") });
  await page.setViewportSize({ width: 360, height: 800 });
  return state;
}
const open = async (page: Page) => {
  await page.goto("/?tab=live");
  await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
};
const pick = async (page: Page, ...names: string[]) => {
  const feed = page.getByTestId("league-feed");
  await feed.getByRole("button", { name: /leagues/i }).first().click();
  for (const n of names) await feed.getByRole("button", { name: n }).click();
  await feed.getByRole("button", { name: /^Leagues \(/ }).click();
};

test("nothing is read until a league is picked, and three is the most", async ({ page }) => {
  const state = await setup(page);
  await open(page);
  const feed = page.getByTestId("league-feed");
  await expect(feed).toContainText("Pick up to 3 leagues");
  expect(state.eoCalls).toEqual([]);
  await feed.getByRole("button", { name: /Pick leagues/ }).click();
  for (const n of ["The Lads", /^Work/, "Family"]) await feed.getByRole("button", { name: n }).click();
  await expect(feed.getByRole("button", { name: "Uni" })).toBeDisabled();
  await expect.poll(() => [...state.eoCalls].sort()).toEqual(["11", "22", "33"]);
});

test("a goal comes up as a banner with the effect on each league, on any tab, then stays in the feed", async ({ page }) => {
  const state = await setup(page);
  await open(page);
  await pick(page, "The Lads", "Work league");
  await expect(page.getByTestId("league-feed-standing").locator("li")).toHaveCount(2);
  await expect(page.getByTestId("league-banner")).toHaveCount(0); // the first look makes up no events

  await page.getByRole("tab", { name: "Scenarios" }).click();
  state.poll = "live-eo-b.json";
  await page.clock.runFor(61_000);

  // the biggest swing first: Palmer is mine and, doubled, Dan's
  const banner = page.getByTestId("league-banner");
  await expect(banner).toContainText("Palmer goal");
  await expect(banner).toContainText("+2.5");
  await expect(banner).toContainText("The Lads: lose to Dan, gain on 3 of 4");
  await expect(banner).toContainText("+5.0");
  await expect(banner).toContainText("gain on all 2");
  await expect(banner).toContainText("1 more coming");
  const box = (await banner.boundingBox())!;
  const tabs = (await page.getByRole("tablist", { name: "Main tabs" }).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(tabs.y + tabs.height); // never over the tabs
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);

  await page.clock.runFor(8_100);
  await expect(banner).toContainText("Isak assist");
  await expect(banner).toContainText("The Lads: lose to Priya");
  await expect(banner).toContainText("lose to Alex");
  await banner.getByRole("button", { name: "Close" }).click();
  await expect(banner).toHaveCount(0);

  await page.getByRole("tab", { name: "Team" }).click();
  await expect(page.getByTestId("league-feed-row")).toHaveCount(2);
});

test("the choice and the feed survive a reload, without asking for the league again or repeating a banner", async ({ page }) => {
  const state = await setup(page);
  await open(page);
  await pick(page, "The Lads");
  state.poll = "live-eo-b.json";
  await page.clock.runFor(61_000);
  await expect(page.getByTestId("league-banner")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
  await expect(page.getByTestId("league-feed-row")).toHaveCount(2);
  await expect(page.getByTestId("league-banner")).toHaveCount(0);
  expect(state.eoCalls).toEqual(["11"]);
});

test("a league that can't be read says so and can be retried", async ({ page }) => {
  await setup(page);
  let fail = true;
  await page.route("**/api/league/eo*", (r) =>
    fail ? r.fulfill({ status: 503, contentType: "application/json", body: "{}" }) : r.fulfill({ contentType: "application/json", body: JSON.stringify({ leagueId: 11, group: LEAGUES["11"] }) }),
  );
  await open(page);
  await pick(page, "The Lads");
  const feed = page.getByTestId("league-feed");
  await expect(feed.getByRole("alert")).toContainText("read your leagues");
  fail = false;
  await feed.getByRole("button", { name: "Retry" }).click();
  await expect(feed.getByTestId("league-feed-standing")).toContainText("The Lads");
});

/** A desktop browser whose notifications are recorded instead of shown. */
async function desktop(page: Page, answer: "granted" | "denied") {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((reply) => {
    type W = Window & { sent: { title: string; body?: string }[]; away: boolean };
    const w = window as unknown as W;
    w.sent = [];
    w.away = false;
    class Fake {
      static permission = sessionStorage.getItem("perm") ?? "default";
      static async requestPermission() {
        sessionStorage.setItem("perm", reply);
        return (Fake.permission = reply);
      }
      constructor(title: string, o?: { body?: string }) {
        w.sent.push({ title, body: o?.body });
      }
      close() {}
    }
    Object.defineProperty(window, "Notification", { value: Fake, configurable: true });
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => (q.includes("pointer: fine") ? ({ matches: true } as MediaQueryList) : real(q));
    Object.defineProperty(document, "visibilityState", { get: () => (w.away ? "hidden" : "visible"), configurable: true });
    document.hasFocus = () => !w.away;
  }, answer);
}
const sent = (page: Page) => page.evaluate(() => (window as unknown as { sent: { title: string; body?: string }[] }).sent);
const away = (page: Page, on: boolean) => page.evaluate((v) => void ((window as unknown as { away: boolean }).away = v), on);

test("goal alerts: off until asked for, then sent while the page is in the background", async ({ page }) => {
  const state = await setup(page);
  await desktop(page, "granted");
  await open(page);
  await pick(page, "The Lads", "Work league");
  const button = page.getByTestId("league-feed").getByRole("button", { name: /Goal alerts/ });
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect((await sent(page)).map((n) => n.title)).toEqual(["Goal alerts are on"]);

  await away(page, true);
  state.poll = "live-eo-b.json";
  await page.clock.runFor(61_000); // the scores are still checked with the page hidden
  await expect.poll(async () => (await sent(page)).length).toBe(3);
  const [, palmer, isak] = await sent(page);
  expect(palmer.title).toBe("Palmer goal +5");
  expect(palmer.body).toContain("The Lads +2.5: lose to Dan, gain on 3 of 4");
  expect(isak.title).toBe("Isak assist +3");
});

test("goal alerts stay quiet with the page in front, and hidden pages don't poll without them", async ({ page }) => {
  const state = await setup(page);
  await desktop(page, "granted");
  await open(page);
  await pick(page, "The Lads");
  await away(page, true);
  state.poll = "live-eo-b.json";
  await page.clock.runFor(61_000);
  await expect(page.getByTestId("league-feed-row")).toHaveCount(0); // not polled
  await away(page, false);
  await page.getByTestId("league-feed").getByRole("button", { name: /Goal alerts/ }).click();
  await page.clock.runFor(61_000);
  const banner = page.getByTestId("league-banner");
  await expect(banner).toBeVisible();
  const box = (await banner.boundingBox())!; // a wide screen: the bottom corner, clear of the tabs
  expect(box.y).toBeGreaterThan(400);
  expect(box.x).toBeGreaterThan(640);
  expect((await sent(page)).map((n) => n.title)).toEqual(["Goal alerts are on"]);
});

test("blocked notifications say so, and a phone isn't offered them", async ({ page, context }) => {
  await setup(page);
  await desktop(page, "denied");
  await open(page);
  await pick(page, "The Lads");
  const feed = page.getByTestId("league-feed");
  await feed.getByRole("button", { name: /Goal alerts/ }).click();
  await expect(feed).toContainText("Notifications are blocked");
  const phone = await context.newPage();
  await setup(phone);
  await open(phone);
  await expect(phone.getByTestId("league-feed-standing")).toBeVisible();
  await expect(phone.getByTestId("league-feed").getByRole("button", { name: /Goal alerts/ })).toHaveCount(0);
});

test("a goal that moves nobody still pops up, with its assist", async ({ page }) => {
  const state = await setup(page);
  LEAGUES["33"] = group("Family", [{ id: 7, name: "Kit", mult: { "7": 1 } }]); // Palmer level with me, Isak nobody's
  await open(page);
  await pick(page, "Family");
  state.poll = "live-eo-b.json";
  await page.clock.runFor(61_000);
  const banner = page.getByTestId("league-banner");
  await expect(banner).toContainText("Palmer goal");
  await expect(banner).toContainText("Isak assist");
  await expect(banner).toContainText("No change in your leagues.");
});
