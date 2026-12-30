import { test, expect } from "@playwright/test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";
import { openFold } from "./folds";

/* Your armband vs the model's (Nat, 22 Dec: stats and decisions): recomputed here from the frozen
 * forecasts, the team's picks and the live stats. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DATA = join(__dirname, "..", "..", "data");
const read = (...p: string[]) => JSON.parse(readFileSync(join(DATA, ...p), "utf8"));

function expected() {
  let agreed = 0, differed = 0, net = 0, won = 0, lost = 0;
  const diffs: { gw: number; pts: number }[] = [];
  for (const f of readdirSync(join(DATA, "predictions"))) {
    const gw = Number(/^gw(\d+)\.json$/.exec(f)?.[1]);
    if (!gw || !existsSync(join(DATA, "picks-1168513", f)) || !existsSync(join(DATA, "event-live", f))) continue;
    const model = read("predictions", f).model as Record<string, number>;
    const picks = read("picks-1168513", f).picks as { element: number; position: number; multiplier: number; is_captain: boolean; is_vice_captain: boolean }[];
    const stats = new Map((read("event-live", f).elements as { id: number; stats: { minutes: number; total_points: number } }[]).map((e) => [e.id, e.stats]));
    const xi = picks.filter((p) => p.position <= 11);
    const first = (ids: number[]) => ids.find((id) => (stats.get(id)?.minutes ?? 0) > 0);
    const mine = first([...xi.filter((p) => p.is_captain), ...xi.filter((p) => p.is_vice_captain)].map((p) => p.element));
    const mod = first(xi.map((p) => p.element).sort((a, b) => (model[b] ?? 0) - (model[a] ?? 0)).slice(0, 2));
    if (mine == null || mod == null) continue;
    if (mine === mod) { agreed++; continue; }
    const mult = Math.max(...xi.map((p) => p.multiplier));
    const d = ((stats.get(mine)!.total_points) - (stats.get(mod)!.total_points)) * (mult - 1);
    differed++; net += d; if (d > 0) won++; if (d < 0) lost++;
    diffs.push({ gw, pts: stats.get(mod)!.total_points });
  }
  return { agreed, differed, net, won, lost, diffs };
}

test("the season card compares your armband with the model's, and names its pick on the weeks you differed", async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Now/ }).click();
  const e = expected();
  await openFold(page, "season-captains");
  const line = page.getByTestId("armband-vs-model");
  await expect(line).toBeVisible();
  await expect(line).toContainText(`agreed ${e.agreed} of ${e.agreed + e.differed}`);
  if (e.differed) {
    await expect(line).toContainText(`your own call ${e.differed} week`);
    await expect(line).toContainText(`(${e.won} better, ${e.lost} worse)`);
    await expect(line).toContainText(`${e.net > 0 ? "+" : e.net < 0 ? "−" : "±"}${Math.abs(e.net)} pts so far vs following it`);
    await page.getByTestId("season-stats").getByRole("button", { name: "Show the weeks" }).click();
    for (const d of e.diffs) await expect(page.getByTestId(`armband-model-gw${d.gw}`)).toContainText(` ${d.pts}`);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("the season card says whether the transfers paid back, recomputed from the picks and live points", async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Now/ }).click();
  const gws = readdirSync(join(DATA, "picks-1168513")).map((f) => Number(/^gw(\d+)\.json$/.exec(f)?.[1])).filter(Boolean).sort((a, b) => a - b);
  const picks = new Map(gws.map((g) => [g, read("picks-1168513", `gw${g}.json`)]));
  const live = (g: number): Map<number, number> | null => (existsSync(join(DATA, "event-live", `gw${g}.json`)) ? new Map((read("event-live", `gw${g}.json`).elements as { id: number; stats: { total_points: number } }[]).map((e) => [e.id, e.stats.total_points])) : null);
  let net = 0, rows = 0, better = 0;
  for (const g of gws) {
    const w = picks.get(g);
    if (w.active_chip === "wildcard" || w.active_chip === "freehit") continue;
    let prev = picks.get(g - 1);
    if (prev?.active_chip === "freehit") prev = picks.get(g - 2);
    if (!prev) continue;
    const before = new Set<number>(prev.picks.map((p: { element: number }) => p.element));
    const after = new Set<number>(w.picks.map((p: { element: number }) => p.element));
    const ins = [...after].filter((id) => !before.has(id));
    const outs = [...before].filter((id) => !after.has(id));
    if (!ins.length) continue;
    let d = 0, counted = 0;
    for (let h = g; h < g + 3; h++) {
      const L = live(h);
      if (!L) continue;
      counted++;
      d += ins.reduce((s, id) => s + (L.get(id) ?? 0), 0) - outs.reduce((s, id) => s + (L.get(id) ?? 0), 0);
    }
    if (!counted) continue;
    d -= w.entry_history.event_transfers_cost;
    rows++; net += d; if (d > 0) better++;
  }
  const line = page.getByTestId("transfer-payback");
  await expect(line).toBeVisible();
  await expect(line).toContainText(`${net >= 0 ? "outscored" : "trailed"} the ones you sold by ${Math.abs(net)} pts over their first 3 weeks (${better} of ${rows} weeks of moves ahead)`);
});
