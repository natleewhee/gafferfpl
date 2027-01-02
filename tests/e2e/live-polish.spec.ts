import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* Live week polish, 21 Dec: names stay on the live 3D pitch on a phone, a hit gets its own line
 * under the scoreboard, and a double gameweek's two fixtures stay in kickoff order. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;
const LIVE = JSON.parse(readFileSync(join(__dirname, "fixtures", "live-a.json"), "utf8"));

async function openLive(page: Page, view: "2d" | "3d", width: number, edit?: (d: typeof LIVE) => void) {
  const body = structuredClone(LIVE);
  edit?.(body);
  await page.context().addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.addInitScript((v) => {
    try { localStorage.setItem("fpl-pitch-view", v); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  }, view);
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/live*", (r) =>
    r.request().url().includes("squad=1")
      ? r.fulfill({ status: 503, contentType: "application/json", body: "{}" })
      : r.fulfill({ contentType: "application/json", body: JSON.stringify(body) }),
  );
  await page.setViewportSize({ width, height: 844 });
  await page.goto("/?tab=live");
}

for (const width of [360, 390]) {
  test(`the live 3D pitch keeps every name at ${width}px, with the opponent on each tag`, async ({ page }) => {
    await openLive(page, "3d", width);
    const now = page.locator("[data-team-half='now']");
    const tags = now.getByTestId("pitch3d").first().locator("[data-tag-layer] [data-tag]");
    await expect(tags).toHaveCount(11, { timeout: 15000 });
    await page.waitForTimeout(1500); // let the tag layout settle
    const info = await tags.evaluateAll((els) =>
      els.map((e) => {
        const chip = e.querySelector("[data-testid='opp-strip']");
        return {
          size: (e as HTMLElement).dataset.tagSize ?? "full",
          chip: chip ? chip.getBoundingClientRect().toJSON() : null,
          fdr: chip?.querySelector("[data-fdr]") != null,
        };
      }),
    );
    for (const t of info) {
      expect(t.size, "names are not dropped to number-only").not.toBe("xs");
      expect(t.chip, "each tag carries its opponent").not.toBeNull();
      expect(t.fdr).toBe(true);
    }
    // the opponent blocks never sit on each other
    const boxes = info.map((t) => t.chip as DOMRect);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `chips ${i} and ${j} overlap`).toBe(true);
      }
  });
}

test("a hit is written once, under the scoreboard, instead of wrapping the score label", async ({ page }) => {
  await openLive(page, "2d", 360, (d) => {
    d.picks.hit = 4;
  });
  // the verdict stays on one row at 360px
  await expect(page.getByTestId("live-verdict")).toBeVisible({ timeout: 15000 });
  expect((await page.getByTestId("live-verdict").boundingBox())!.height).toBeLessThan(32);
  const note = page.getByTestId("hit-note");
  await expect(note).toBeVisible({ timeout: 15000 });
  await expect(note).toContainText("after your −4 hit");
  const board = page.getByTestId("live-scoreboard");
  const labels = await board.locator(".eyebrow").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  for (const h of labels) expect(h, "each label stays on one line").toBeLessThan(20);
});

test("a double gameweek keeps its fixtures in kickoff order, the played one faded", async ({ page }) => {
  await openLive(page, "2d", 390, (d) => {
    const konsa = d.squad.find((s: { id: number }) => s.id === 2);
    konsa.legs = [
      { label: "ARS (A)", fdr: 4, over: true },
      { label: "BOU (H)", fdr: 2, over: false },
    ];
  });
  const token = page.locator("[data-team-half='now']").getByRole("button", { name: /^Konsa,/ }).first();
  await token.waitFor({ timeout: 15000 });
  const legs = token.getByTestId("opp-strip").locator("[data-fdr]");
  await expect(legs).toHaveText(["ARS (A)", "BOU (H)"]);
  await expect(legs.first()).toHaveAttribute("data-over", "true");
  await expect(legs.nth(1)).not.toHaveAttribute("data-over", "true");
  expect(await token.getAttribute("aria-label")).toMatch(/ARS away, difficulty 4, played and BOU home, difficulty 2/);
  // the player sheet shows the same two blocks
  await token.click();
  const sheet = page.getByRole("dialog", { name: /Konsa live points/ });
  await expect(sheet.getByTestId("opp-strip").locator("[data-fdr]")).toHaveText(["ARS (A)", "BOU (H)"]);
  await expect(sheet).toContainText("Double gameweek");
});

test("on the live 3D pitch a double's two clubs sit side by side, clear of the points", async ({ page }) => {
  await openLive(page, "3d", 390, (d) => {
    const konsa = d.squad.find((s: { id: number }) => s.id === 2);
    konsa.legs = [
      { label: "ARS (A)", fdr: 4, over: true },
      { label: "BOU (H)", fdr: 2, over: false },
    ];
  });
  const tag = page.locator("[data-team-half='now'] [data-tag-layer] [data-tag]").filter({ hasText: "Konsa" }).first();
  await tag.waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  const legs = tag.locator("[data-testid='opp-strip'] [data-fdr]");
  await expect(legs).toHaveText(["ARS", "BOU"]);
  const [a, b] = await legs.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
  expect(Math.abs(a.top - b.top), "one row, not stacked").toBeLessThan(2);
  const pts = await tag.locator("span.font-mono").first().evaluate((e) => e.getBoundingClientRect().right);
  expect(a.left).toBeGreaterThanOrEqual(pts - 1);
  await expect(legs.first()).toHaveCSS("text-decoration-line", "line-through");
});

test("the live 3D pitch is not crowded at 360px: no tag covers another player or another tag", async ({ page }) => {
  await openLive(page, "3d", 360);
  const layer = page.locator("[data-team-half='now'] [data-tag-layer]");
  await expect(layer.locator("[data-placed]")).toHaveCount(11, { timeout: 15000 });
  await page.waitForTimeout(1500);
  const boxes = await layer.locator("[data-tag]").evaluateAll((els) => els.map((e) => ({ name: e.textContent, ...(e.getBoundingClientRect().toJSON() as DOMRect) })));
  const host = (await layer.boundingBox())!;
  const clash: string[] = [];
  for (const a of boxes)
    for (const b of boxes) {
      if (a === b) continue;
      // a figure stands just under his own tag, about a tenth of the pitch tall
      const fig = { left: b.left + b.width / 2 - 8, right: b.left + b.width / 2 + 8, top: b.bottom, bottom: b.bottom + host.height * 0.08 };
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) clash.push(`${a.name} on ${b.name}'s tag`);
      if (a.left < fig.right && fig.left < a.right && a.top < fig.bottom && fig.top < a.bottom) clash.push(`${a.name} on ${b.name}`);
    }
  expect(clash).toEqual([]);
  // a tag with a rising points float goes above the others, so the +6 is never under one
  const lifted = await layer.locator("[data-tag]").last().evaluate((el) => {
    const f = document.createElement("span");
    f.className = "fx-float";
    el.appendChild(f);
    const z = Number(getComputedStyle(el).zIndex);
    f.remove();
    return z;
  });
  expect(lifted).toBe(2);
});

test("the feed shows the newest event, and the earlier ones open on a tap without moving the pitch before that", async ({ page }) => {
  const at = Date.now();
  await page.addInitScript((t) => {
    const item = (i: number, name: string) => ({ key: `k${i}`, id: i, name, what: ["scored"], delta: 4, minutes: 50 + i, at: t });
    localStorage.setItem("gaffer-feed:6", JSON.stringify(["Newest", "Second", "Third", "Fourth"].map((n, i) => item(i, n))));
  }, at);
  await openLive(page, "2d", 360);
  const feed = page.getByTestId("live-feed");
  await expect(feed).toContainText("Newest", { timeout: 15000 });
  await expect(feed).not.toContainText("Second");
  expect((await feed.boundingBox())!.height, "two lines at most").toBeLessThan(60);
  const more = feed.getByRole("button", { name: /3 earlier/ });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(feed.locator("li")).toHaveCount(3);
});

test("bench cover stays away when every starter still to play is covered", async ({ page }) => {
  await openLive(page, "2d", 390, (d) => {
    // only Porro is left to play, and the bench has cover for him
    for (const p of d.squad as { id: number; webName: string }[])
      if (p.webName !== "Porro" && !d.liveByElement[p.id].fixtureStarted) Object.assign(d.liveByElement[p.id], { fixtureStarted: true, fixtureFinished: true, minutes: 90 });
  });
  await expect(page.getByTestId("to-play-line")).toContainText("2 to play", { timeout: 15000 }); // Porro, and Van Dijk on the pitch
  await expect(page.getByTestId("bench-cover")).toHaveCount(0);
});
