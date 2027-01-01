import { test, expect } from "@playwright/test";
import { chipPlan, chipPlanText } from "../../src/lib/chipPlan";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* "GW17 at a glance" (21 Dec): the Next half's captain, best transfer and what to watch, above the
 * pitch, each a tap from its section. */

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

test("the digest sits above the pitch with the captain and the best transfer", async ({ page }) => {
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

  const week = fc.scenarios.byHorizon["3"];
  const top = week[0];
  const roll = week.find((s: { transfersIn: unknown[] }) => s.transfersIn.length === 0);
  if (top.transfersIn.length && roll) {
    const gain = top.netPoints - roll.netPoints;
    const g = `${gain >= 0 ? "+" : "−"}${Math.abs(gain).toFixed(1)}`;
    await expect(digest.getByTestId("digest-transfer")).toContainText(`${g} pts vs rolling over 3 GWs`);
  }
  // every row is a full tap target
  for (const h of await digest.getByRole("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(h).toBeGreaterThanOrEqual(43.5); // 44px, give or take sub-pixel layout
});

test("tapping a row lands on its section, clear of the sticky header, with focus there", async ({ page }) => {
  // reduced motion: an instant jump (the installed test clock would hold a smooth scroll still)
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openNext(page, beforeDeadline());
  await page.getByTestId("digest-captain").click();
  const target = page.locator("[data-team-half='next']").getByTestId("captain-fold");
  await expect(target).toHaveAttribute("open", ""); // the jump opens the closed card
  await expect(target).toBeFocused();
  await expect
    .poll(async () => {
      const [box, header] = await Promise.all([target.boundingBox(), page.locator("header").first().boundingBox()]);
      return box!.y - (header!.y + header!.height);
    })
    .toBeGreaterThanOrEqual(0);
  const box = await target.boundingBox();
  expect(box!.y).toBeLessThan(400);
});

test("after the deadline the digest goes", async ({ page }) => {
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
    // nothing else to watch either (1 Jan data: "price may fall: Tavernier"), so the row shows its caveat
    p.priceWatch = null;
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
});

test("with no FPL ban-risk data, the caveat still shows beside other items on the Watch row", async ({ page, context }) => {
  const fc = latest();
  for (const p of fc.squad.players) {
    if (p.availability) delete p.availability.risks;
    p.priceWatch = null;
  }
  // one starter about to fall in price puts an item on the row
  const starter = fc.squad.players.find((p: { id: number }) => fc.squad.startingXi.includes(p.id));
  starter.priceWatch = { percent: -95, likelihood: -5 };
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
  await expect(watch).toContainText(`price may fall: ${starter.webName}`);
  await expect(watch).toContainText("ban-risk data not in this build yet");
  await expect(watch).not.toContainText("no ban risks");
});

test("chips about to run out, and a price move on the best transfer, show in the digest", async ({ page }) => {
  const fc = latest();
  await openNext(page, beforeDeadline());
  const digest = page.getByTestId("next-digest");
  await expect(digest).toBeVisible();
  // chips: shown only when a group runs out within three deadlines
  const open = (fc.chips ?? []).filter((c: { availableNow: boolean }) => c.availableNow);
  const soon = open.some((c: { expiresGw: number }) => c.expiresGw - fc.targetGameweek + 1 <= 3);
  const planned = chipPlan({ ...fc, squadPlayers: fc.squad.players });
  // a Triple Captain or Free Hit for this week alone is already on the captain or transfer row
  const said = planned.length > 0 && planned.every((a) => a.gameweek === fc.targetGameweek && (a.chip === "3xc" || a.chip === "freehit"));
  if (said) await expect(digest.getByTestId("digest-chips")).toHaveCount(0);
  else if (planned.length) await expect(digest.getByTestId("digest-chips")).toContainText(chipPlanText(planned));
  else if (soon) await expect(digest.getByTestId("digest-chips")).toContainText(/use (by GW\d+|this week)/);
  else await expect(digest.getByTestId("digest-chips")).toHaveCount(0);
  // price: the same FPL signal as Scenarios' "sell first" / "buy first"
  type W = { percent?: number; likelihood?: number } | null | undefined;
  const sig = (w: W) => (!w || typeof w.percent !== "number" ? null : w.percent >= 90 || (w.likelihood ?? 0) >= 4 ? "rise" : w.percent <= -90 || (w.likelihood ?? 0) <= -4 ? "fall" : null);
  const watch = new Map([...(fc.pool ?? []), ...fc.squad.players].map((p: { id: number; priceWatch: W }) => [p.id, sig(p.priceWatch)]));
  const top = fc.scenarios.byHorizon["3"][0];
  const sells = top.transfersOut.filter((p: { id: number }) => watch.get(p.id) === "fall").map((p: { webName: string }) => p.webName);
  const buys = top.transfersIn.filter((p: { id: number }) => watch.get(p.id) === "rise").map((p: { webName: string }) => p.webName);
  const note = digest.getByTestId("digest-price");
  if (!sells.length && !buys.length) await expect(note).toHaveCount(0);
  for (const n of sells) await expect(note).toContainText(`sell ${n}`);
  for (const n of buys) await expect(note).toContainText(`buy ${n}`);
});

/** A guest's Next half, five hours before the deadline, with the committed forecast changed by `edit`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function openGuest(page: import("@playwright/test").Page, edit: (fc: any) => void) {
  const fc = latest();
  edit(fc);
  await page.clock.install({ time: Date.parse(fc.deadlineTime) - 5 * 3_600_000 });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/forecast*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...fc, teamName: "Guest FC" }) }));
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/?team=999111&tab=squad");
  await expect(page.getByTestId("next-digest")).toBeVisible();
  return fc;
}
const quiet = { percent: 3, likelihood: 0, hourlyRate: 0, changeThisGw: 0, netTransfers: 100 };
type P = { id: number; webName: string; availability?: Record<string, unknown> | null; priceWatch?: unknown };

/* The warnings that used to be a ten-row checklist: on the Watch line, and only when there is one. */

test("Watch names the players one yellow from a ban, once, with no wall of FPL wording", async ({ page }) => {
  const note = "This player currently has 4 Premier League yellow cards and will face a 1-match suspension on receiving their next.";
  const fc = await openGuest(page, (f) => {
    for (const p of f.squad.players as P[]) p.availability = { ...p.availability, risks: [] };
    for (const i of [0, 1]) f.squad.players[i].availability.risks = [{ kind: "suspension_risk", gameweek: null, notes: note }];
  });
  const watch = page.getByTestId("digest-watch");
  // each with their chance of the booking, by position (engine/config.py BRINK_BOOKING_RATE)
  const pct: Record<string, number> = { GKP: 3, DEF: 14, MID: 19, FWD: 7 };
  const named = [0, 1].map((i) => `${fc.squad.players[i].webName} ${pct[fc.squad.players[i].position]}%`).join(", ");
  await expect(watch).toContainText(`one yellow from a ban, chance of that booking: ${named}`);
  await expect(watch).not.toContainText("Premier League yellow cards");
});

test("Watch says there are no ban risks only when FPL's data covers the whole squad", async ({ page }) => {
  const clear = (f: { squad: { players: P[]; yourBench?: number[] } }, covered: (i: number) => boolean) => {
    f.squad.yourBench = []; // no bench line, so the all-clear wording shows
    f.squad.players.forEach((p, i) => {
      p.availability = { status: "a", chance: null, news: "", risks: covered(i) ? [] : undefined };
      p.priceWatch = quiet;
    });
  };
  await openGuest(page, (f) => clear(f, () => true));
  const watch = page.getByTestId("digest-watch");
  await expect(watch).toContainText("No doubts in your XI, no ban risks in your squad");
  await page.unroute("**/api/forecast*");
  const fc = latest();
  clear(fc, (i) => i === 0);
  await page.route("**/api/forecast*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...fc, teamName: "Guest FC" }) }));
  await page.reload();
  await expect(watch).toContainText("no ban risks among the 1 of 15 players FPL covers");
});

test("Watch names an owned player whose price may fall, and stays quiet when none will", async ({ page }) => {
  const fc = await openGuest(page, (f) => {
    for (const p of f.squad.players as P[]) p.priceWatch = quiet;
    f.squad.players[0].priceWatch = { ...quiet, percent: 96.5, likelihood: 4 };
    f.squad.players[1].priceWatch = { ...quiet, percent: -99.3, likelihood: -5 };
  });
  const watch = page.getByTestId("digest-watch");
  await expect(watch).toContainText(`price may fall: ${fc.squad.players[1].webName}`);
  await page.unroute("**/api/forecast*");
  fc.squad.players[1].priceWatch = quiet;
  await page.route("**/api/forecast*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...fc, teamName: "Guest FC" }) }));
  await page.reload();
  await expect(watch).toBeVisible();
  await expect(watch).not.toContainText("price");
});

test("with no captain picked the digest says so", async ({ page }) => {
  await openGuest(page, (f) => {
    f.captain = null;
    f.viceCaptain = null;
  });
  await expect(page.getByTestId("digest-captain")).toContainText("No captain picked yet");
});
