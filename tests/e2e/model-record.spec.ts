import { test, expect } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
    // it lives in the header menu, out of the way of the week's decisions
    await expect(page.getByTestId("model-record")).toHaveCount(0);
    await page.getByRole("button", { name: "Team options" }).click();
    await page.getByRole("menuitem", { name: "Model track record" }).click();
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
    // where it runs hot or cold, recomputed from the frozen forecasts and the real points
    const data = join(__dirname, "..", "..", "data");
    const boots = readdirSync(join(data, "bootstrap-static")).filter((f) => f.endsWith(".json")).sort();
    const boot = JSON.parse(readFileSync(join(data, "bootstrap-static", boots.at(-1)!), "utf8"));
    const posOf = new Map((boot.elements as { id: number; element_type: number }[]).map((e) => [e.id, ["", "GKP", "DEF", "MID", "FWD"][e.element_type]]));
    const sums = new Map<string, { n: number; d: number }>();
    for (const f of readdirSync(join(data, "predictions")).filter((x) => /^gw\d+\.json$/.test(x))) {
      if (!existsSync(join(data, "event-live", f))) continue;
      const model = JSON.parse(readFileSync(join(data, "predictions", f), "utf8")).model as Record<string, number | null>;
      const prevFile = join(data, "event-live", `gw${Number(f.slice(2, -5)) - 1}.json`);
      const prevMin = new Map(existsSync(prevFile) ? (JSON.parse(readFileSync(prevFile, "utf8")).elements as { id: number; stats: { minutes: number } }[]).map((e) => [e.id, e.stats.minutes]) : []);
      const pts = new Map((JSON.parse(readFileSync(join(data, "event-live", f), "utf8")).elements as { id: number; stats: { total_points: number } }[]).map((e) => [e.id, e.stats.total_points]));
      for (const [k, x] of Object.entries(model)) {
        const pos = posOf.get(Number(k));
        if (x == null || (prevMin.get(Number(k)) ?? 0) < 60 || !pos || !pts.has(Number(k))) continue;
        const s = sums.get(pos) ?? { n: 0, d: 0 };
        s.n++; s.d += pts.get(Number(k))! - x;
        sums.set(pos, s);
      }
    }
    for (const [pos, s] of sums) {
      if (s.n < 30) continue;
      const b = Math.round((s.d / s.n) * 10) / 10;
      await expect(card.getByTestId(`model-record-bias-${pos}`)).toHaveText(new RegExp(`${pos}\\s*${b > 0 ? "\\+" : b < 0 ? "−" : ""}${Math.abs(b).toFixed(1)}$`));
    }
    // nothing spills sideways at 360px
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
