import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* axe-core on every tab (owner team, mocked live gameweek, 2D pitch). Fails on any serious or critical
 * violation, and on a page without an h1. Colour contrast is part of the run, so a token change that
 * drops text below 4.5:1 fails here.
 *
 * One rule is left out on purpose: label-content-name-mismatch on the pitch's player buttons. Their name
 * reads "Van Dijk, DEF, 3 points, Playing · 62'…", which holds the player's name a voice-control user would
 * say; axe wants the run-together visible tokens ("3 Van Dijk 62") in order, which reads worse for screen
 * readers. Any other button that trips it still fails. */

const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const fixture = (n: string) => readFileSync(join(__dirname, "fixtures", n), "utf8");

type Violation = { id: string; impact: string | null; help: string; nodes: { target: string[]; flip?: boolean; element?: Element }[] };

async function axe(page: Page): Promise<Violation[]> {
  await page.addScriptTag({ content: AXE });
  return page.evaluate(async () => {
    const run = (window as unknown as { axe: { run: (c: Document, o: object) => Promise<{ violations: Violation[] }> } }).axe.run;
    const r = await run(document, { resultTypes: ["violations"], elementRef: true });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => ({ target: n.target, flip: !!n.element?.matches("[data-flip]") })) }));
  });
}

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("fpl-pitch-view", "2d");
    } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  await page.route("**/resources.premierleague.com/**", (r) =>
    r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>' }),
  );
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/live*", (r) =>
    r.request().url().includes("squad=1")
      ? r.fulfill({ status: 503, contentType: "application/json", body: "{}" })
      : r.fulfill({ contentType: "application/json", body: fixture("live-eo.json") }),
  );
});

for (const tab of ["live", "squad", "scenarios", "leagues"]) {
  test(`no serious accessibility problems on the ${tab} tab`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/?tab=${tab}`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.waitForLoadState("networkidle");
    const violations = await axe(page);
    const pitchOnly = (v: Violation) =>
      v.id === "label-content-name-mismatch" && v.nodes.every((n) => n.flip);
    const bad = violations.filter(
      (v) => (v.impact === "serious" || v.impact === "critical" || v.id === "page-has-heading-one") && !pitchOnly(v),
    );
    expect(bad.map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
  });
}
