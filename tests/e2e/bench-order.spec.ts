import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";

/* The Bench order check reads YOUR bench (last week's order) against the model's xP and minutes risk,
 * not the model's own bench. Expected text recomputed from the forecast. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DIR = join(__dirname, "..", "..", "data", "forecast");

test("At a glance tells you to reorder your bench when a stronger sub sits behind a weaker one", async ({ context, page }) => {
  const f = readdirSync(DIR).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DIR, f), "utf8"));
  type P = { id: number; webName: string; position: string; availability?: { chance: number | null } };
  const byId = new Map((fc.squad.players as P[]).map((p) => [p.id, p]));
  const up = (fc.upcoming as { gameweek: number; players: { id: number; projectedPoints: number; minutesRisk: boolean }[] }[]).find((u) => u.gameweek === fc.targetGameweek)!;
  const bench = (fc.squad.yourBench as number[])
    .map((id) => byId.get(id)!)
    .filter((p) => p.position !== "GKP")
    .map((p) => {
      const u = up.players.find((x) => x.id === p.id)!;
      return { name: p.webName, xp: u.projectedPoints, risk: u.minutesRisk || (p.availability?.chance != null && p.availability.chance < 75) };
    });
  let fix: { a: (typeof bench)[number]; b: (typeof bench)[number] } | null = null;
  outer: for (let i = 0; i < bench.length; i++)
    for (let j = i + 1; j < bench.length; j++) {
      const a = bench[i], b = bench[j];
      if (b.xp - a.xp >= 0.5 || (a.risk && !b.risk && b.xp >= a.xp)) { fix = { a, b }; break outer; }
    }
  test.skip(!fix, "this week's bench is already in order");

  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
  await expect(page.getByTestId("digest-watch")).toContainText(`Put ${fix!.b.name} ahead of ${fix!.a.name} on your bench`);
});
