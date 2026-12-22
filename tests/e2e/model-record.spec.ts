import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* Model track record (Nat, 22 Dec: stats and decisions, not looks): how far to trust the picks, from
 * data/record/running.json. The test recomputes every figure from the file. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const file = JSON.parse(readFileSync(join(__dirname, "..", "..", "data", "record", "running.json"), "utf8"));
const weeks = (file.entries as { gameweek: number; modelPoints?: number | null; baselinePoints?: number | null }[])
  .filter((e) => typeof e.modelPoints === "number" && typeof e.baselinePoints === "number")
  .map((e) => ({ gw: e.gameweek, d: e.modelPoints! - e.baselinePoints! }));
const mean = weeks.reduce((s, w) => s + w.d, 0) / weeks.length;
const se = Math.sqrt(weeks.reduce((s, w) => s + (w.d - mean) ** 2, 0) / (weeks.length - 1) / weeks.length);

{
  const id = "1168513";
  test(`the record card (shown to guests too: no owner check) matches running.json and fits 360px`, async ({ context, page }) => {
    await context.addCookies([{ name: "fpl_team_id", value: id, url: ORIGIN }]);
    await page.clock.install({ time: beforeDeadline() });
    await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/?tab=squad");
    await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
    const card = page.getByTestId("model-record");
    await expect(card).toBeVisible();
    await expect(page.getByText(`Model track record · ${weeks.length} GW`)).toBeVisible();
    const r = Math.round(mean * 10) / 10;
    await expect(card.getByTestId("model-record-pergw")).toHaveText(`${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(1)}`);
    await expect(card.getByTestId("model-record-wins")).toHaveText(`${weeks.filter((w) => w.d > 0).length}/${weeks.length}`);
    await expect(card.getByTestId("model-record-totals")).toContainText(`${Math.round(file.summary.modelTotal)} vs ${Math.round(file.summary.baselineTotal)} pts`);
    await expect(card.getByTestId("model-record-verdict")).toContainText(`(±${se.toFixed(1)} pts/GW)`);
    await expect(card.getByTestId("model-record-bars")).toHaveAttribute("aria-label", new RegExp(`GW${weeks[0].gw} `));
    const gaps = [];
    for (let g = 1; g < weeks.at(-1)!.gw; g++) if (!weeks.some((w) => w.gw === g)) gaps.push(`GW${g}`);
    if (gaps.length) await expect(card.getByTestId("model-record-missing")).toHaveText(`No prediction was saved for ${gaps.join(", ")}.`);
    // nothing spills sideways at 360px
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
