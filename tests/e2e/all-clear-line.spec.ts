import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/* The folded "All clear" line in This week's decisions reads as plain statements, one per check. */

function latestForecast() {
  const dir = join(__dirname, "..", "..", "data", "forecast");
  const latest = readdirSync(dir)
    .map((f) => /^gw(\d+)\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(b[1]) - Number(a[1]))[0][0];
  return JSON.parse(readFileSync(join(dir, latest), "utf8"));
}

test("the all-clear line reads as plain statements, one per check", async ({ page, context }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  const fc = latestForecast();
  for (const p of fc.squad.players) p.availability = { ...p.availability, risks: [] };
  await page.setViewportSize({ width: 360, height: 844 });
  await page.clock.install({ time: Date.parse(fc.deadlineTime) - 5 * 3_600_000 });
  await context.clearCookies();
  await page.route("**/api/forecast*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...fc, teamName: "Guest FC" }) }));
  await page.goto("/?team=999111&tab=squad");
  const clear = page.getByTestId("checklist-all-clear");
  await expect(clear).toContainText("All clear:");
  await expect(clear).toContainText("no suspension or loan-ban flags");
  await expect(clear).not.toContainText("(FPL flags none)");
  await expect(clear).not.toContainText(", ");
});
