import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/* A guest (any team but the app's own) can plan transfers: saved on their phone only, shown on the
 * pitch at once, kept across a reload, never sent to the server (Nat, 11 Dec). */

function latestForecast() {
  const dir = join(__dirname, "..", "..", "data", "forecast");
  const latest = readdirSync(dir)
    .map((f) => /^gw(\d+)\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(b[1]) - Number(a[1]))[0][0];
  return JSON.parse(readFileSync(join(dir, latest), "utf8"));
}

test("a guest saves a plan on the phone, sees it on the pitch, keeps it on reload and can undo it", async ({ page, context }) => {
  const fc = latestForecast();
  await context.clearCookies();
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "2d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.clock.install({ time: Date.parse(fc.deadlineTime) - 5 * 3_600_000 });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/forecast*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...fc, teamName: "Guest FC" }) }));
  const serverWrites: string[] = [];
  await page.route("**/api/transfers*", (r) => {
    serverWrites.push(r.request().method());
    return r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ locked: true }) });
  });
  await page.route("**/api/rebuild*", (r) => {
    serverWrites.push(`rebuild ${r.request().method()}`);
    return r.fulfill({ status: 401, contentType: "application/json", body: "{}" });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?team=999111&tab=squad");

  const next = page.locator("[data-team-half='next']");
  await next.locator("button[data-flip]").first().click();
  await page.getByRole("button", { name: /^Replace / }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("li button").first().click();
  await dialog.getByRole("button", { name: "Save transfer" }).click();
  await expect(dialog.getByRole("status")).toContainText("Saved");
  await expect(dialog.getByRole("status")).toContainText("Saved on this phone only, never sent anywhere");
  await page.keyboard.press("Escape");

  await expect(next.getByTestId("preview-banner")).toContainText("1 saved transfer");
  const stored = await page.evaluate(() => localStorage.getItem("gaffer-phone-transfers:999111"));
  expect(JSON.parse(stored!).transfers).toHaveLength(1);

  // kept across a reload
  await page.reload();
  await expect(page.locator("[data-team-half='next']").getByTestId("preview-banner")).toContainText("1 saved transfer");

  // undo from the transfer form
  const form = page.getByRole("button", { name: /^Log a transfer \(1 pending\)/ });
  await page.getByRole("tab", { name: /^Scenarios$/ }).click();
  await form.click();
  await page.getByRole("button", { name: /^Remove / }).first().click();
  await expect(page.getByRole("status").filter({ hasText: "Removed:" })).toBeVisible();
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("gaffer-phone-transfers:999111")))!).transfers).toHaveLength(0);

  expect(serverWrites, "a guest plan never reaches the server").toEqual([]);
});
