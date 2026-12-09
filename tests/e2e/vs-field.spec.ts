import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* The Live tab's "Vs the field" card, from a mocked /api/live payload that carries comparison groups
 * (fixtures/live-eo.json: live-a plus eoGroups and four popular players the manager does not own). */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    // the card does not depend on the pitch: use the flat 2D tokens, as the other Live specs do, so a
    // runner without hardware WebGL never decides whether the pitch's buttons appear
    try { if (!localStorage.getItem("fpl-pitch-view")) localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  // headshots come from FPL's site: never reach it from a test
  await page.route("**/resources.premierleague.com/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>' }),
  );
  await page.route("**/api/recap*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.clock.install({ time: Date.parse("2026-10-11T13:48:00Z") }); // 21:48 in Singapore
});

async function mock(page: Page, name = "live-eo.json") {
  await page.route("**/api/live*", (route) =>
    route.request().url().includes("squad=1")
      ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" })
      : route.fulfill({ contentType: "application/json", body: fixture(name) }),
  );
}

async function open(page: Page) {
  await page.goto("/?tab=live");
  await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
}

test("the card shows the switch, the comparison line, edges and threats", async ({ page }) => {
  await mock(page);
  await open(page);
  const card = page.getByTestId("vs-field");
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name: "Vs the field" })).toBeVisible();
  const sw = card.getByTestId("vs-switch");
  await expect(sw.getByRole("button")).toHaveText(["Top 1k", "Overall", "League \u25be"]);
  await expect(sw.getByRole("button", { name: "Top 1k" })).toHaveAttribute("aria-pressed", "true");
  expect((await sw.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await expect(card.getByTestId("vs-line")).toHaveText("You 50 · Top 1k 29.8 · Overall 17.0");
  // the headline answers "am I beating them?" for the chosen group, above the line it comes from
  await expect(card.getByTestId("vs-delta")).toHaveText(/\+20\.2\s*pts ahead of the Top 1k average/);
  await expect(card.getByTestId("vs-proxy-note")).toHaveCount(0);
  // three edges and three threats, biggest first; the armband gets a (c)
  await expect(card.locator("[data-testid=vs-edge]:visible")).toHaveText([/\+160%\s*Saka\s©/, /\+90%\s*Raya/, /\+80%\s*Van Dijk/]);
  await expect(card.locator("[data-testid=vs-threat]:visible")).toHaveText([/−95%\s*Salah · plays 23:30/, /−60%\s*Isak · full time/, /−45%\s*Foden · plays 23:30/]);
  // the card sits after the headline numbers and before the still-to-play card
  const order = await page.evaluate(() => {
    const at = (sel: string) => document.querySelector(sel)?.getBoundingClientRect().top ?? -1;
    return [at("[data-testid=vs-field]"), at("[data-testid=rank-threats]")];
  });
  expect(order[0]).toBeGreaterThan(0);
  expect(order[0]).toBeLessThan(order[1]);
});

test("Show all lists the rest", async ({ page }) => {
  await mock(page);
  await open(page);
  const card = page.getByTestId("vs-field");
  const threats = card.locator("[data-testid=vs-threat]:visible");
  const edges = card.locator("[data-testid=vs-edge]:visible");
  await expect(threats).toHaveCount(3);
  await expect(edges).toHaveCount(3);
  await card.getByText("Show all").click();
  await expect(threats).toHaveCount(4); // Rice is the fourth
  await expect(threats.last()).toContainText("Rice");
  await expect(edges).toHaveCount(10);
});

test("switching to Overall shows ownership, not EO, and is remembered", async ({ page }) => {
  await mock(page);
  await open(page);
  const card = page.getByTestId("vs-field");
  await card.getByRole("button", { name: "Overall" }).click();
  await expect(card.getByRole("button", { name: "Overall" })).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByTestId("vs-proxy-note")).toContainText("ownership, not EO");
  await expect(card.locator("[data-testid=vs-edge]:visible").first()).toContainText("+170%");
  await expect(card.locator("[data-testid=vs-threat]:visible").first()).toContainText("−70%");
  await page.reload();
  await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
  await expect(page.getByTestId("vs-field").getByRole("button", { name: "Overall" })).toHaveAttribute("aria-pressed", "true");
});

test("without Top 1k the card opens on Overall", async ({ page }) => {
  const payload = JSON.parse(fixture("live-eo.json"));
  delete payload.eoGroups.top1k;
  await page.route("**/api/live*", (route) =>
    route.request().url().includes("squad=1")
      ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" })
      : route.fulfill({ contentType: "application/json", body: JSON.stringify(payload) }),
  );
  await open(page);
  const card = page.getByTestId("vs-field");
  await expect(card.getByRole("button", { name: "Top 1k" })).toHaveCount(0);
  await expect(card.getByTestId("vs-line")).toHaveText("You 50 · Overall 17.0");
  await expect(card.getByTestId("vs-proxy-note")).toBeVisible();
});

test("no card when the payload has no comparison groups", async ({ page }) => {
  await mock(page, "live-a.json");
  await open(page);
  await expect(page.getByTestId("rank-threats")).toBeVisible();
  await expect(page.getByTestId("vs-field")).toHaveCount(0);
});

for (const width of [390, 360]) {
  test(`no sideways scroll at ${width}px, and every control is 44px to tap`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mock(page);
    await open(page);
    const card = page.getByTestId("vs-field");
    await card.getByText("Show all").click();
    const scroll = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
    expect(scroll.w).toBeLessThanOrEqual(scroll.c);
    const box = await card.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    for (const b of await card.locator("button, summary").all()) {
      await b.scrollIntoViewIfNeeded();
      const r = (await b.boundingBox())!;
      // the segment's pills are 36px tall inside a 44px bar, with a tap area that covers the bar
      const tap = await b.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        let top = rect.top, bottom = rect.bottom;
        const probe = (y: number) => document.elementFromPoint(rect.left + rect.width / 2, y)?.closest("button, summary") === el;
        while (probe(top - 1)) top -= 1;
        while (probe(bottom + 1)) bottom += 1;
        return bottom - top;
      });
      expect(Math.max(r.height, tap), (await b.textContent()) ?? "").toBeGreaterThanOrEqual(43);
    }
  });
}

/** Replays the two polls of live-eo; `poll.current` can be switched mid-test. */
async function mockPolls(page: Page, poll: { current: "live-eo.json" | "live-eo-b.json" }) {
  await page.route("**/api/live*", (route) =>
    route.request().url().includes("squad=1")
      ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" })
      : route.fulfill({ contentType: "application/json", body: fixture(poll.current) }),
  );
}
const nextPoll = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test.describe("Swings", () => {
  test("a new poll adds its events, priced against the chosen group, and they survive a reload", async ({ page }) => {
    const poll = { current: "live-eo.json" as "live-eo.json" | "live-eo-b.json" };
    await mockPolls(page, poll);
    await open(page);
    const swings = page.getByTestId("vs-swings");
    await expect(swings).toBeVisible();
    await expect(swings.locator("p")).toBeHidden(); // collapsed, and nothing has happened yet
    await swings.getByText("Swings").click();
    await expect(swings).toContainText("will appear here as they happen");

    poll.current = "live-eo-b.json"; // Palmer scores (I have him, 130% of the top 1k have him) and Isak assists (I don't)
    await nextPoll(page);
    const lines = swings.getByTestId("vs-swing");
    await expect(lines).toHaveText(["Isak assist +3 → −1.8 vs Top 1k", "Palmer goal +5 → −1.5 vs Top 1k"]); // newest first

    // another group re-prices the same events
    await page.getByTestId("vs-switch").getByRole("button", { name: "Overall" }).click();
    await expect(lines).toHaveText(["Isak assist +3 → −1.2 vs Overall", "Palmer goal +5 → +3.8 vs Overall"]);

    await page.reload();
    await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
    await page.getByTestId("vs-swings").getByText("Swings").click();
    await expect(page.getByTestId("vs-swings").getByTestId("vs-swing")).toHaveCount(2);
    await expect(page.getByTestId("vs-swings").getByTestId("vs-swing").first()).toContainText("Isak assist +3");
  });

  test("an event that happened while the page was closed shows up on the next visit", async ({ page }) => {
    const poll = { current: "live-eo.json" as "live-eo.json" | "live-eo-b.json" };
    await mockPolls(page, poll);
    await open(page); // first visit stores the baseline
    poll.current = "live-eo-b.json";
    await page.reload(); // the goal came in while nobody was looking
    await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
    const swings = page.getByTestId("vs-swings");
    await swings.getByText("Swings").click();
    await expect(swings.getByTestId("vs-swing")).toHaveCount(2);
  });

  test("nothing animates under prefers-reduced-motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const poll = { current: "live-eo.json" as "live-eo.json" | "live-eo-b.json" };
    await mockPolls(page, poll);
    await open(page);
    poll.current = "live-eo-b.json";
    await nextPoll(page);
    const swings = page.getByTestId("vs-swings");
    await swings.getByText("Swings").click();
    await expect(swings.getByTestId("vs-swing")).toHaveCount(2);
    const moving = await swings.evaluate((el) =>
      [el, ...el.querySelectorAll("*")].filter((n) => {
        const s = getComputedStyle(n);
        return (s.animationName !== "none" && parseFloat(s.animationDuration) > 0) || parseFloat(s.transitionDuration) > 0;
      }).length,
    );
    expect(moving).toBe(0);
  });
});

test.describe("League option", () => {
  const leagueGroup = { id: "league", label: "Mates", gameweek: 6, n: 8, asOf: "2026-10-10T17:30:00Z", avgHit: 0, eo: { "6": 100, "11": 50, "101": 25 } };
  const leaguesBody = JSON.stringify({ gameweek: 6, generatedAt: "x", leagues: [{ leagueId: 1, leagueName: "Mates" }, { leagueId: 2, leagueName: "Work" }], league: null });

  async function mockLeague(page: Page, eo: { calls: string[]; fail?: boolean; label?: string; lists?: string[] }) {
    await mock(page);
    await page.route(/\/api\/league(\?|$)/, (r) => {
      eo.lists?.push(r.request().url()); // the Leagues tab asks too (full standings); the picker asks for ?list=1
      return r.fulfill({ contentType: "application/json", body: leaguesBody });
    });
    await page.route(/\/api\/league\/eo/, (r) => {
      eo.calls.push(r.request().url());
      if (eo.fail) return r.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "FPL /x -> 500", code: "fpl_down" }) });
      return r.fulfill({ contentType: "application/json", body: JSON.stringify({ leagueId: 1, group: { ...leagueGroup, label: eo.label ?? leagueGroup.label } }) });
    });
  }

  test("pick a league, see its numbers, and fetch only once per gameweek", async ({ page }) => {
    const eo = { calls: [] as string[], lists: [] as string[] };
    await mockLeague(page, eo);
    await open(page);
    const card = page.getByTestId("vs-field");
    await expect(card.getByTestId("vs-switch").getByRole("button")).toHaveText(["Top 1k", "Overall", "League ▾"]);
    expect(eo.calls).toHaveLength(0); // nothing is fetched until it is wanted
    await card.getByRole("button", { name: /^League/ }).click();
    await expect(card.getByTestId("vs-league-picker").getByRole("button")).toHaveText(["Mates", "Work"]);
    // the picker's list is the light ?list=1 call, not the full standings
    expect(eo.lists!.some((u) => new URL(u).searchParams.get("list") === "1")).toBe(true);
    await card.getByTestId("vs-league-picker").getByRole("button", { name: "Mates" }).click();
    await expect(card.getByTestId("vs-line")).toContainText("Mates");
    await expect(card.getByTestId("vs-league-picker")).toHaveCount(0);
    await expect(card.locator("[data-testid=vs-edge]:visible").first()).toContainText("+100%"); // Saka: 200 - 100
    expect(eo.calls).toHaveLength(1);
    expect(eo.calls[0]).toContain("leagueId=1");
    // reload: the choice and the numbers come back without another request
    await page.reload();
    await page.getByRole("button", { name: /^Van Dijk,/ }).waitFor();
    await expect(page.getByTestId("vs-line")).toContainText("Mates");
    expect(eo.calls).toHaveLength(1);
  });

  test("the headline uses the league's own average, even when the league is called Top 1k", async ({ page }) => {
    const eo = { calls: [] as string[], label: "Top 1k" };
    await mockLeague(page, eo);
    await open(page);
    const card = page.getByTestId("vs-field");
    const top1k = await card.getByTestId("vs-delta").textContent();
    await card.getByRole("button", { name: /^League/ }).click();
    await card.getByTestId("vs-league-picker").getByRole("button", { name: "Mates" }).click();
    await expect(card.getByTestId("vs-delta")).toContainText("the average in Top 1k");
    // the league's own numbers: You 50 against its average, not the real Top 1k's 29.8
    const line = (await card.getByTestId("vs-line").textContent())!;
    const leagueAvg = Number(line.split(" · ").at(-1)!.replace("Top 1k ", ""));
    const shown = (await card.getByTestId("vs-delta").textContent())!.replace("\u2212", "-");
    expect(Number(shown.match(/^[+-]?[\d.]+/)![0])).toBeCloseTo(50 - leagueAvg, 1);
    expect(shown).not.toBe(top1k);
  });

  test("a failure says so in plain words and Retry works", async ({ page }) => {
    const eo = { calls: [] as string[], fail: true };
    await mockLeague(page, eo);
    await open(page);
    const card = page.getByTestId("vs-field");
    await card.getByRole("button", { name: /^League/ }).click();
    await card.getByTestId("vs-league-picker").getByRole("button", { name: "Mates" }).click();
    const err = card.getByTestId("vs-league-error");
    await expect(err).toContainText("FPL isn't answering right now");
    await expect(err).not.toContainText("/x");
    eo.fail = false;
    await err.getByRole("button", { name: "Retry" }).click();
    await expect(card.getByTestId("vs-line")).toContainText("Mates");
    await expect(err).toHaveCount(0);
  });

  test("a slow league shows a loading line, with no sideways scroll at 360px", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await mock(page);
    await page.route(/\/api\/league(\?|$)/, (r) => r.fulfill({ contentType: "application/json", body: leaguesBody }));
    await page.route(/\/api\/league\/eo/, async (r) => {
      await new Promise((res) => setTimeout(res, 800));
      await r.fulfill({ contentType: "application/json", body: JSON.stringify({ leagueId: 2, group: { ...leagueGroup, label: "Work" } }) });
    });
    await open(page);
    const card = page.getByTestId("vs-field");
    await card.getByRole("button", { name: /^League/ }).click();
    await card.getByTestId("vs-league-picker").getByRole("button", { name: "Work" }).click();
    await expect(card.getByTestId("vs-league-loading")).toBeVisible();
    const w = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(w[0]).toBeLessThanOrEqual(w[1]);
    await expect(card.getByTestId("vs-line")).toContainText("Work");
  });
});

test("the headline follows the switch, and edges and threats sit side by side at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await mock(page);
  await open(page);
  const card = page.getByTestId("vs-field");
  await card.getByTestId("vs-switch").getByRole("button", { name: "Overall" }).click();
  await expect(card.getByTestId("vs-delta")).toHaveText(/\+33\.0\s*pts ahead of the overall average/);
  await card.getByTestId("vs-switch").getByRole("button", { name: "Top 1k" }).click();
  const edge = await card.locator("[data-testid=vs-edge]:visible").first().boundingBox();
  const threat = await card.locator("[data-testid=vs-threat]:visible").first().boundingBox();
  expect(Math.abs(edge!.y - threat!.y)).toBeLessThan(4); // same row
  expect(threat!.x).toBeGreaterThan(edge!.x + edge!.width - 1);
  // nothing in the card runs past its edge
  const box = (await card.boundingBox())!;
  const widest = await card.evaluate((el) => Math.max(...[...el.querySelectorAll("*")].map((c) => c.getBoundingClientRect().right)));
  expect(widest).toBeLessThanOrEqual(box.x + box.width + 0.5);
  // the legend is one tap away, inside Show all
  await card.getByText("Show all").click();
  await expect(card.getByTestId("vs-legend")).toContainText("effective ownership");
});
