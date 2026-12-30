import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chipPlan, chipPlanText } from "../../src/lib/chipPlan";
import type { Forecast } from "../../src/lib/snapshots";
import { beforeDeadline } from "./beforeDeadline";

/* Chips that expire inside the forecast get one week each (consensus fix: the Free Hit card said
 * "save it" for a chip with three deadlines left, and nothing stopped two chips sharing a week). */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");

test("At a glance and the chip card carry the same one-chip-a-week plan", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Forecast;
  const plan = chipPlan({ ...fc, squadPlayers: fc.squad.players });
  test.skip(plan.length === 0, "no chip expires inside this forecast");
  const text = chipPlanText(plan);

  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
  // a Triple Captain or Free Hit for this week alone is said on the captain or transfer row instead
  const said = plan.every((a) => a.gameweek === fc.targetGameweek && (a.chip === "3xc" || a.chip === "freehit"));
  if (said) await expect(page.getByTestId("digest-chips")).toHaveCount(0);
  else await expect(page.getByTestId("digest-chips")).toContainText(text);

  await page.goto("/?tab=scenarios");
  if (plan.length > 1) await expect(page.getByTestId("chip-plan")).toContainText(text);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
