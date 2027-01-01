import { test, expect } from "@playwright/test";
import { beforeDeadline } from "./beforeDeadline";
import { openFold } from "./folds";

/* Scenarios at 360px (21 Dec audit): each transfer reads out → in on one line, arrows aligned. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test("every transfer pair reads out → in side by side at 360px, no name shortened, for 1, 3 and 5 GW", async ({ page, context }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.addInitScript(() => {
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=scenarios");
  for (const h of ["1 GW", "3 GW", "5 GW"]) {
    await page.getByRole("button", { name: h, exact: true }).first().click();
    const pairs = page.getByTestId("transfer-pair").filter({ visible: true });
    await expect(pairs.first()).toBeVisible();
    const rows = await pairs.evaluateAll((els) =>
      els.map((e) => {
        const [out, , inn] = Array.from(e.children).map((c) => c.getBoundingClientRect());
        // no name shortened with an ellipsis
        const cut = Array.from(e.querySelectorAll(".truncate")).some((n) => n.scrollWidth > n.clientWidth + 0.5);
        const label = e.querySelector("[data-testid='price-soon']") != null; // a third line: "sell first"
        // three lines come to 57.5px at 360px (1 Jan data: Tavernier "sell first"); a fourth would add 15
        return { text: e.textContent, oneLine: Math.abs(out.top - inn.top) < 2 && !cut, h: e.getBoundingClientRect().height, max: label ? 62 : 40 };
      }),
    );
    for (const r of rows) {
      expect(r.oneLine, `${h}: "${r.text}"`).toBe(true);
      expect(r.h, `${h}: "${r.text}" height (name over price)`).toBeLessThan(r.max);
    }
  }
});

test("a player to sell who is about to fall, or to buy who is about to rise, is marked", async ({ page, context }) => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const dir = "data/forecast";
  const f = readdirSync(dir).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
  type W = { percent?: number; likelihood?: number } | null | undefined;
  const sig = (w: W) => (!w || typeof w.percent !== "number" ? null : w.percent >= 90 || (w.likelihood ?? 0) >= 4 ? "rise" : w.percent <= -90 || (w.likelihood ?? 0) <= -4 ? "fall" : null);
  const watch = new Map<number, string | null>([...fc.pool, ...fc.squad.players].map((p: { id: number; priceWatch: W }) => [p.id, sig(p.priceWatch)]));
  const top = fc.scenarios.byHorizon["3"][0];
  const marked = [
    ...top.transfersOut.filter((p: { id: number }) => watch.get(p.id) === "fall"),
    ...top.transfersIn.filter((p: { id: number }) => watch.get(p.id) === "rise"),
  ].map((p: { webName: string }) => p.webName);

  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=scenarios");
  const card = page.getByTestId("transfer-pair").filter({ visible: true }).first().locator("xpath=ancestor::div[contains(@class,'space-y-1.5')][1]");
  await expect(card).toBeVisible();
  const soon = card.getByTestId("price-soon");
  await expect(soon).toHaveCount(marked.length);
  for (const name of marked) await expect(card.getByTitle(name, { exact: true })).toContainText(/sell first|buy first/);
});

test("a later week in the multi-week plan carries no 'sell first' / 'buy first': that advice is for this week", async ({ page, context }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=scenarios");
  await openFold(page, "multi-week-plan");
  const rows = page.locator("[data-testid^='plan-row-']");
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  expect(n).toBeGreaterThan(1);
  for (let i = 1; i < n; i++) {
    const row = rows.nth(i);
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    const body = row.locator("xpath=..");
    await expect(body.getByTestId("transfer-pair").first()).toBeVisible();
    await expect(body.getByTestId("price-soon")).toHaveCount(0);
  }
});
