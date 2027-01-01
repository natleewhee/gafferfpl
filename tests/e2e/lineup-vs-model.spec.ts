import { test, expect } from "@playwright/test";
import { beforeDeadline } from "./beforeDeadline";

/* Your starting XI vs the model's from the same fifteen (Nat, 22 Dec: stats and decisions). The
 * numbers are checked in tests/unit/lineupVsModel.test.ts; here, that the line reaches the owner's
 * season card. A guest's card gets no armband object, so no line (AppShell passes null). */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test("the owner's season card compares the starting XI with the model's", async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Now/ }).click();
  const line = page.getByTestId("lineup-vs-model");
  await expect(line).toBeVisible();
  await expect(line).toContainText(/Your starting XI (outscored|trailed) the model’s pick from the same 15 by \d+ pts over \d+ weeks?/);
});
