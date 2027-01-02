import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* Each History row against FPL's gameweek average, and the season line for it (Nat, 22 Dec: stats).
 * A guest's forecast is served with averages filled in, since the committed one may predate them. */

const DIR = join(__dirname, "..", "..", "data", "forecast");

function latest() {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  return JSON.parse(readFileSync(join(DIR, f), "utf8"));
}

test("History rows say how each week went against the average, and the season card sums it up", async ({ page, context }) => {
  const fc = latest();
  const rows = fc.history.gameweeks as { gameweek: number; points: number; average?: number; top1k?: number }[];
  rows.forEach((g) => {
    g.average = g.points - 3; // three above the average every week
    delete g.top1k; // the committed file has real ones
  });
  const last = rows[rows.length - 1];
  last.top1k = last.points + 5; // and five behind the top 1k in the latest week, the only one with it
  await context.clearCookies();
  await page.clock.install({ time: beforeDeadline() });
  await page.addInitScript(() => {
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/forecast*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...fc, teamName: "Guest FC" }) }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?team=999111&tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Now/ }).click();
  const first = page.locator("#history-rows li").first().getByTestId("history-row-vs-avg");
  await expect(first).toBeVisible();
  await expect(first).toContainText("3 vs avg");
  await expect(first.locator("[data-tone='up']")).toHaveCount(1);
  const top = page.locator("#history-rows li").first().getByTestId("history-row-vs-top1k");
  await expect(top).toContainText("5");
  await expect(top).toHaveAttribute("data-tone", "down");
  const tile = page.getByTestId("season-average");
  await expect(tile).toContainText(`+3 a week vs the average, above it ${rows.length} of ${rows.length}`);
  await expect(tile).toContainText("−5 vs the top 1k over 1 GW");
});
