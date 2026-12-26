import { test, expect } from "@playwright/test";
import { chipPlan, chipPlanText } from "../../src/lib/chipPlan";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* "GW17 at a glance" (21 Dec): the Next half's captain, best transfer and what to watch, above the
 * pitch, each a tap from its section. And the decisions card no longer prints the XI's total as a gain. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

function latest() {
  const dir = join(__dirname, "..", "..", "data", "forecast");
  const f = readdirSync(dir).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  return JSON.parse(readFileSync(join(dir, f), "utf8"));
}

async function openNext(page: import("@playwright/test").Page, time: number) {
  await page.context().addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time });
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
}

test("the digest sits above the pitch and agrees with the decisions card", async ({ page }) => {
  const fc = latest();
  await openNext(page, beforeDeadline());
  const next = page.locator("[data-team-half='next']");
  const digest = next.getByTestId("next-digest");
  await expect(digest).toBeVisible();
  await expect(digest.getByRole("heading")).toHaveText(`GW${fc.targetGameweek} AT A GLANCE`);
  // above the pitch
  const [d, pitch] = await Promise.all([digest.boundingBox(), next.getByText(/^MODEL · GW/).first().boundingBox()]);
  expect(d!.y).toBeLessThan(pitch!.y);

  if (fc.captain) await expect(digest.getByTestId("digest-captain")).toContainText(fc.captain.webName);

  const week = fc.scenarios.byHorizon["1"];
  const top = week[0];
  const roll = week.find((s: { transfersIn: unknown[] }) => s.transfersIn.length === 0);
  if (top.transfersIn.length && roll) {
    const gain = top.netPoints - roll.netPoints;
    const g = `${gain >= 0 ? "+" : "−"}${Math.abs(gain).toFixed(1)}`;
    await expect(digest.getByTestId("digest-transfer")).toContainText(`${g} pts vs rolling`);
    // the decisions card says the same, and no longer calls the XI's total a gain
    const decisions = next.getByTestId("decisions");
    await expect(decisions).toContainText(`${g} pts on rolling it · ${top.netPoints.toFixed(1)} projected`);
    await expect(decisions).not.toContainText("net pts");
  }
  // every row is a full tap target
  for (const h of await digest.getByRole("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(h).toBeGreaterThanOrEqual(43.5); // 44px, give or take sub-pixel layout
});

test("tapping a row lands on its section, clear of the sticky header, with focus there", async ({ page }) => {
  // reduced motion: an instant jump (the installed test clock would hold a smooth scroll still)
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openNext(page, beforeDeadline());
  await page.getByTestId("digest-watch").click();
  const decisions = page.locator("[data-team-half='next']").getByTestId("decisions");
  await expect(decisions).toBeFocused();
  await expect
    .poll(async () => {
      const [box, header] = await Promise.all([decisions.boundingBox(), page.locator("header").first().boundingBox()]);
      return box!.y - (header!.y + header!.height);
    })
    .toBeGreaterThanOrEqual(0);
  const box = await decisions.boundingBox();
  expect(box!.y).toBeLessThan(400);
});

test("after the deadline the digest goes, like the decisions card", async ({ page }) => {
  const fc = latest();
  await openNext(page, Date.parse(fc.deadlineTime) + 60_000);
  await expect(page.locator("[data-team-half='next']").getByText(/^MODEL · GW/).first()).toBeVisible();
  await expect(page.getByTestId("next-digest")).toHaveCount(0);
});

test("with no FPL ban-risk data in the build, the digest never says there are none", async ({ page, context }) => {
  const fc = latest();
  for (const p of fc.squad.players) {
    if (p.availability) delete p.availability.risks;
    if (p.availability) p.availability.status = "a";
    if (p.availability) p.availability.chance = null;
  }
  await context.clearCookies();
  await page.clock.install({ time: beforeDeadline() });
  await page.addInitScript(() => {
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/forecast*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...fc, teamName: "Guest FC" }) }));
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/?team=999111&tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
  const watch = page.getByTestId("digest-watch");
  await expect(watch).toContainText("ban-risk data not in this build yet");
  await expect(watch).not.toContainText("no ban risks");
  await expect(watch).toContainText("go to this week's decisions"); // said to screen readers
});

test("chips about to run out, and a price move on the best transfer, show in the digest", async ({ page }) => {
  const fc = latest();
  await openNext(page, beforeDeadline());
  const digest = page.getByTestId("next-digest");
  await expect(digest).toBeVisible();
  // chips: shown only when a group runs out within three deadlines, as the decisions card's amber
  const open = (fc.chips ?? []).filter((c: { availableNow: boolean }) => c.availableNow);
  const soon = open.some((c: { expiresGw: number }) => c.expiresGw - fc.targetGameweek + 1 <= 3);
  const planned = chipPlan({ ...fc, squadPlayers: fc.squad.players });
  if (planned.length) await expect(digest.getByTestId("digest-chips")).toContainText(chipPlanText(planned));
  else if (soon) await expect(digest.getByTestId("digest-chips")).toContainText(/use (by GW\d+|this week)/);
  else await expect(digest.getByTestId("digest-chips")).toHaveCount(0);
  // price: the same FPL signal as Scenarios' "sell first" / "buy first"
  type W = { percent?: number; likelihood?: number } | null | undefined;
  const sig = (w: W) => (!w || typeof w.percent !== "number" ? null : w.percent >= 90 || (w.likelihood ?? 0) >= 4 ? "rise" : w.percent <= -90 || (w.likelihood ?? 0) <= -4 ? "fall" : null);
  const watch = new Map([...(fc.pool ?? []), ...fc.squad.players].map((p: { id: number; priceWatch: W }) => [p.id, sig(p.priceWatch)]));
  const top = fc.scenarios.byHorizon["1"][0];
  const sells = top.transfersOut.filter((p: { id: number }) => watch.get(p.id) === "fall").map((p: { webName: string }) => p.webName);
  const buys = top.transfersIn.filter((p: { id: number }) => watch.get(p.id) === "rise").map((p: { webName: string }) => p.webName);
  const note = digest.getByTestId("digest-price");
  if (!sells.length && !buys.length) await expect(note).toHaveCount(0);
  for (const n of sells) await expect(note).toContainText(`sell ${n}`);
  for (const n of buys) await expect(note).toContainText(`buy ${n}`);
});
