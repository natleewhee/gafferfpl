import { test, expect, type Page } from "@playwright/test";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { beforeDeadline } from "./beforeDeadline";
import { openFold } from "./folds";

/** the model's variance factor (src/lib/fieldEdge.ts OVERDISPERSION), restated so the test checks it */
const OVERDISPERSION = 3;

/* "GW17 vs the Top 1k" (Nat, 22 Dec: stats and decisions, not looks): the model's XI against the
 * field before the deadline. The test recomputes every figure from the data files. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const DATA = join(__dirname, "..", "..", "data");

function load(kind: "top1k" | "overall" = "top1k") {
  const f = readdirSync(join(DATA, "forecast")).filter((x) => /^gw\d+\.json$/.test(x)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).at(-1)!;
  const fc = JSON.parse(readFileSync(join(DATA, "forecast", f), "utf8"));
  let eoGw = fc.targetGameweek - 1;
  while (eoGw > 0 && !existsSync(join(DATA, "eo", `${kind}-gw${eoGw}.json`))) eoGw--;
  const eo = JSON.parse(readFileSync(join(DATA, "eo", `${kind}-gw${eoGw}.json`), "utf8"));
  const pool = new Map(fc.pool.map((p: { id: number; perGameweek: number[] }) => [p.id, p]));
  const xp = (id: number) => (pool.get(id) as { perGameweek: number[] } | undefined)?.perGameweek[0] ?? 0;
  // last week's chips out: Triple Captain off the most-captained, then scale to 1,200%
  const eoMap = new Map(Object.entries(eo.eo as Record<string, number>).map(([k, v]) => [Number(k), v]));
  const top = Object.entries((eo.captainPct ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1])[0];
  if (top && eo.chips?.["3xc"]) eoMap.set(Number(top[0]), Math.max(0, eoMap.get(Number(top[0]))! - eo.chips["3xc"]));
  const total = [...eoMap.values()].reduce((s, v) => s + v, 0);
  for (const [k, v] of eoMap) eoMap.set(k, (v * 1200) / total);
  const field = [...eoMap].reduce((s, [id, v]) => s + (pool.has(id) ? (v / 100) * xp(id) : 0), 0) - (eo.avgHit ?? 0);
  const edgeOf = (xi: number[], c: number | null, hit = 0) => xi.reduce((s, id) => s + xp(id) * (id === c ? 2 : 1), 0) - hit - field;
  const pBeat = (xi: number[], c: number | null, hit = 0) => {
    const m = new Map(xi.map((id) => [id, id === c ? 2 : 1]));
    const ids = new Set([...m.keys(), ...[...eoMap.keys()].filter((id) => pool.has(id))]);
    const sd = Math.sqrt([...ids].reduce((s, id) => s + ((m.get(id) ?? 0) - (eoMap.get(id) ?? 0) / 100) ** 2 * OVERDISPERSION * xp(id), 0));
    const z = edgeOf(xi, c, hit) / sd;
    // Φ(z) via erf
    const t = 1 / (1 + 0.3275911 * Math.abs(z / Math.SQRT2));
    const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
    return Math.round((z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2) * 100);
  };
  return { fc, eo, eoGw, edgeOf, pBeat };
}
const sgn = (n: number) => {
  const r = (Math.sign(n) * Math.round(Math.abs(n) * 10)) / 10;
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r).toFixed(1)}`;
};

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.clock.install({ time: beforeDeadline() });
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.setViewportSize({ width: 360, height: 800 });
});

const openNext = async (page: Page) => {
  await page.goto("/?tab=squad");
  await page.getByRole("group", { name: "Now or next gameweek" }).getByRole("button", { name: /^Next/ }).click();
};
/** The card is on Scenarios, closed, under the transfer options. */
const openCard = async (page: Page) => {
  await page.goto("/?tab=scenarios");
  return openFold(page, "next-vs-field");
};

test("the edge, threats and edges match the data, and At a glance leads to the card", async ({ page }) => {
  const { fc, eo, eoGw, edgeOf, pBeat } = load();
  await openNext(page);
  // At a glance carries the edge, and a tap opens the card on Scenarios
  const row = page.getByTestId("digest-field");
  await expect(row).toContainText(`${sgn(edgeOf(fc.squad.startingXi, fc.captain.id))} xP vs the Top 1k`);
  await row.click();
  await expect(page.getByRole("tab", { name: "Scenarios" })).toHaveAttribute("aria-selected", "true");
  const card = page.getByTestId("next-vs-field");
  await expect(card).toHaveAttribute("open", "");
  await expect(card).toContainText(`GW${eoGw}’s Top 1k picks (${eo.n.toLocaleString("en-GB")} managers)`);
  await expect(card.getByTestId("field-edge")).toHaveText(sgn(edgeOf(fc.squad.startingXi, fc.captain.id)));
  await expect(card.getByTestId("field-pbeat")).toHaveText(`${pBeat(fc.squad.startingXi, fc.captain.id)}%`);
  // the top threat is a player the field owns and the model's XI doesn't
  const xi = new Set(fc.squad.startingXi);
  const threat = (await card.getByTestId("field-row-threat").first().locator("span.truncate").textContent())!.trim();
  const tp = fc.pool.find((p: { webName: string }) => p.webName === threat);
  expect(tp, threat).toBeTruthy();
  expect(xi.has(tp.id)).toBe(false);
  expect(eo.eo[String(tp.id)]).toBeGreaterThan(0);
});

test("each one-week transfer option is scored against the field, from its own XI and captain", async ({ page }) => {
  const { fc, edgeOf, pBeat } = load();
  const week = fc.scenarios.byHorizon["1"];
  const roll = week.find((s: { transfersIn: unknown[] }) => s.transfersIn.length === 0);
  test.skip(!roll || week.length < 2, "no roll and move in this forecast");
  await openCard(page);
  const opts = page.getByTestId("field-option");
  await expect(opts).toHaveCount(week.length); // once the pool has arrived
  const rollEdge = edgeOf(roll.xiByGw[0], roll.captainByGw[0], roll.hitCost);
  for (const s of week) {
    const name = s.transfersIn.length ? s.transfersIn.map((p: { webName: string }) => p.webName).join(", ") : "Roll the transfer";
    const e = edgeOf(s.xiByGw[0], s.captainByGw[0], s.hitCost);
    // match the option's name exactly: "Branthwaite" is also inside "Branthwaite, Barnes"
    const li = opts.filter({ has: page.locator("span", { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) });
    await expect(li.getByTestId("field-option-pbeat")).toHaveText(`${pBeat(s.xiByGw[0], s.captainByGw[0], s.hitCost)}%`);
    if (s !== roll) await expect(li).toContainText(`${sgn(e - rollEdge)} xP`);
  }
});

test("each captain candidate shows the Top 1k's captaincy and the chance to beat them with him (C)", async ({ page }) => {
  const { fc, eo, pBeat } = load();
  await openNext(page);
  await openFold(page, "captain-fold");
  const list = page.getByTestId("captain-shortlist");
  await expect(list).toBeVisible();
  const rows = list.locator("li");
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const id = Number(await row.getAttribute("data-player-id"));
    const raw = (eo.captainPct ?? {})[String(id)] ?? 0;
    const cap = raw > 0 && raw < 0.5 ? "<1" : String(Math.round(raw));
    const line = row.getByTestId("captain-vs-field");
    await expect(line).toContainText(`Top 1k captain ${cap}%`);
    await expect(line).toContainText(`${pBeat(fc.squad.startingXi, id)}% to beat them with him as captain`);
  }
});

test("against the average manager: the overall sample's edge and the chance to beat the week's average", async ({ page }) => {
  const { fc, eo, eoGw, edgeOf, pBeat } = load("overall");
  await openCard(page);
  const line = page.getByTestId("field-average");
  await expect(line).toBeVisible();
  await expect(line).toContainText(`${eo.n.toLocaleString("en-GB")}-manager sample, GW${eoGw} picks`);
  await expect(line).toContainText(`${sgn(edgeOf(fc.squad.startingXi, fc.captain.id))} xP`);
  await expect(line).toContainText(`${pBeat(fc.squad.startingXi, fc.captain.id)}% to beat the week’s average score`);
});
