import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/* Team fixtures name the best player by the model on each easy run (Nat, 22 Dec: stats and decisions).
 * The easy teams are read from the table's own tags; the players are recomputed from the forecast. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");

test("each easy-run team gets its top player you don't own by xP over the table's weeks, with his price", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8"));
  type P = { id: number; team: string; webName: string; price: number; perGameweek: number[] };
  const owned = new Set((fc.squad.players as { id: number }[]).map((x) => x.id));
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=scenarios");
  const table = page.getByTestId("team-fixtures");
  await table.locator("summary").click();
  const gwHeads = await table.getByRole("columnheader").allTextContents();
  const span = gwHeads.filter((t) => /GW\d+/.test(t)).length;
  const easy = await table.locator('[data-tag="easy"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-team")!));
  expect(easy.length).toBeGreaterThan(0);
  const parts = easy.map((team) => {
    const best = (fc.pool as P[])
      .filter((p) => p.team === team && !owned.has(p.id))
      .map((p) => ({ p, t: p.perGameweek.slice(0, span).reduce((s, x) => s + x, 0) }))
      .sort((a, b) => b.t - a.t)[0];
    return `${team} ${best.p.webName} ${best.t.toFixed(1)} (£${best.p.price.toFixed(1)}m)`;
  });
  const line = page.getByTestId("run-targets");
  await expect(line).toBeVisible();
  await expect(line).toContainText(parts.join(" · "));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
