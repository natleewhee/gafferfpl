import { test, expect, type Locator } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* Nat, 16 Dec (option A, "always show"): every player on the pitch shows this gameweek's opponent
 * as an FDR-coloured strip, "BOU (H)", without a tap, on the model's pitch and the live pitch, in
 * every match state. The fixtures table colours whole cells the same way. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const FDR_RGB = ["rgb(34, 197, 94)", "rgb(74, 222, 128)", "rgb(148, 163, 184)", "rgb(251, 146, 60)", "rgb(239, 68, 68)"];

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
});

async function legsOf(strips: Locator) {
  return strips.locator("[data-fdr]").evaluateAll((els) =>
    els.map((e) => ({
      text: e.textContent ?? "",
      fdr: e.getAttribute("data-fdr"),
      bg: getComputedStyle(e).backgroundColor,
      size: parseFloat(getComputedStyle(e).fontSize),
      cut: e.scrollWidth > e.clientWidth + 0.5,
    })),
  );
}

function expectReadable(legs: Awaited<ReturnType<typeof legsOf>>) {
  expect(legs.length).toBeGreaterThan(0);
  for (const l of legs) {
    expect(l.text).toMatch(/^[A-Z]{3} \([HA]\)$/);
    expect(l.size, l.text).toBeGreaterThanOrEqual(12);
    if (l.fdr) expect(l.bg, `${l.text} is coloured by its FDR`).toBe(FDR_RGB[Number(l.fdr) - 1]);
  }
}

test("the model's pitch: every starter shows its opponent and FDR at 360px, and says it aloud", async ({ page }) => {
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  const next = page.locator("[data-team-half='next']");
  await next.getByTestId("pitch-bench").first().waitFor();
  const strips = next.getByTestId("opp-strip");
  expect(await strips.count()).toBeGreaterThanOrEqual(15); // XI plus the bench
  expectReadable(await legsOf(strips));
  const label = await next.getByRole("button", { name: /xP, [A-Z]{3} (home|away)/ }).first().getAttribute("aria-label");
  expect(label).toMatch(/difficulty [1-5]/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  // a five-across row leaves ~57px a token: no two opponent blocks may touch
  const boxes = await strips.evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      expect(apart, `strips ${i} and ${j} overlap`).toBe(true);
    }
});

test("the live pitch: the opponent stays on every tag, before, during and after the match", async ({ page }) => {
  const live = readFileSync(join(__dirname, "fixtures", "live-a.json"), "utf8");
  await page.route("**/api/live*", (r) =>
    r.request().url().includes("squad=1") ? r.fulfill({ status: 503, contentType: "application/json", body: "{}" }) : r.fulfill({ contentType: "application/json", body: live }),
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=live");
  const vvd = page.getByRole("button", { name: /^Van Dijk,/ }).first();
  await vvd.waitFor();
  await expect(vvd.getByTestId("opp-strip")).toHaveCount(1);
  expect(await vvd.getAttribute("aria-label")).toMatch(/^Van Dijk, \w+, [A-Z]{3} (home|away)/);
  const tokens = page.getByRole("button", { name: /^[^,]+, (GKP|DEF|MID|FWD), / });
  const n = await tokens.count();
  expect(n).toBeGreaterThanOrEqual(11);
  for (let i = 0; i < n; i++) await expect(tokens.nth(i).getByTestId("opp-strip")).toHaveCount(1);
  expectReadable(await legsOf(page.getByTestId("opp-strip")));
});

test("the fixtures table colours each opponent cell by its FDR, at 12px", async ({ page }) => {
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  const ticker = page.getByTestId("fixture-ticker").first();
  await ticker.locator("summary").click();
  const legs = await legsOf(ticker);
  expect(legs.length).toBeGreaterThan(0);
  for (const l of legs) {
    expect(l.size, l.text).toBeGreaterThanOrEqual(12);
    expect(l.cut, `${l.text} is shown whole`).toBe(false);
    if (l.fdr) expect(l.bg, l.text).toBe(FDR_RGB[Number(l.fdr) - 1]);
  }
});
