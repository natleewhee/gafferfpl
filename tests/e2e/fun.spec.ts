import { test, expect, type Locator, type Page } from "@playwright/test";

/* Playing with the 3D pitch, and the trophy room. Uses the app's own team and the checked-in forecast. */

const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "fpl_team_id", value: "1168513", url: ORIGIN }]);
  await page.addInitScript(() => {
    try { localStorage.setItem("fpl-pitch-view", "3d"); } catch {}
    (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck = true;
  });
  for (const api of ["live", "recap"]) {
    await page.route(`**/api/${api}*`, (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "none in tests" }) }));
  }
});

async function squadPitch(page: Page): Promise<Locator> {
  await page.goto("/?tab=squad");
  const pitch = page.locator("[data-team-half='next'] [data-testid=pitch3d]").first();
  await pitch.scrollIntoViewIfNeeded();
  await pitch.locator("canvas").waitFor();
  return pitch;
}
/** Click the canvas at a point, in one go, so the ball can't roll away between looking and tapping. */
const tapBall = (pitch: Locator) =>
  pitch.locator("canvas").evaluate((c: HTMLCanvasElement) => {
    if (!c.dataset.ball) return false;
    const [x, y] = c.dataset.ball.split(",").map(Number);
    const r = c.getBoundingClientRect();
    c.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: r.left + x, clientY: r.top + y }));
    return true;
  });

test("tapping the ball blasts it, nobody is selected, and the passing starts again", async ({ page }) => {
  test.slow();
  const pitch = await squadPitch(page);
  await expect(pitch).toHaveAttribute("data-passes", /[1-9]/, { timeout: 20000 });
  await expect.poll(async () => (await tapBall(pitch)) && (await pitch.getAttribute("data-poke")), { timeout: 15000 }).toBe("blast");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const at = Number(await pitch.getAttribute("data-passes"));
  await expect.poll(async () => Number(await pitch.getAttribute("data-passes")), { timeout: 45000 }).toBeGreaterThan(at);
});

test("double-tapping a player gets keepy-uppies; a single tap still opens him at once", async ({ page }) => {
  test.slow();
  const pitch = await squadPitch(page);
  const taps = (n: number) =>
    pitch.locator("canvas").evaluate((c: HTMLCanvasElement, count) => {
      // the middle of a player: a little under his name tag (the last is a forward, whose tag has room to sit right over him)
      const tag = [...c.parentElement!.querySelectorAll("[data-tag-layer] [data-placed]")].at(-1)!.getBoundingClientRect();
      for (let i = 0; i < count; i++) c.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: tag.left + tag.width / 2, clientY: tag.bottom + 12 }));
    }, n);
  await pitch.locator("[data-tag-layer] [data-placed]").first().waitFor();
  await expect(pitch).not.toHaveAttribute("data-settling", /.*/);
  await taps(1);
  await expect(pitch).toHaveAttribute("data-focus", /\d+/);
  await expect(pitch).not.toHaveAttribute("data-celebrating", /.+/);
  await page.keyboard.press("Escape");
  await expect(pitch).not.toHaveAttribute("data-focus", /.+/);
  await page.waitForTimeout(1500); // the camera glides back
  await taps(2);
  await expect(pitch).toHaveAttribute("data-celebrating", "juggle");
  await expect(pitch).not.toHaveAttribute("data-celebrating", /.+/, { timeout: 60000 }); // and he stops
});

test("shaking the phone, or the menu, knocks the players over", async ({ page }) => {
  const pitch = await squadPitch(page);
  await pitch.locator("[data-placed]").first().waitFor();
  await page.evaluate(async () => {
    for (let i = 0; i < 4; i++) {
      window.dispatchEvent(new DeviceMotionEvent("devicemotion", { acceleration: { x: 30, y: 0, z: 0 } }));
      await new Promise((r) => setTimeout(r, 150));
    }
  });
  await expect(pitch).toHaveAttribute("data-poke", "shake");
  await pitch.evaluate((el: HTMLElement) => delete el.dataset.poke);
  await expect
    .poll(async () => {
      if (await pitch.getAttribute("data-poke")) return true;
      await page.getByTestId("team-menu-button").click();
      await page.getByRole("menuitem", { name: /Shake the players/ }).click();
      await page.waitForTimeout(1500);
      return !!(await pitch.getAttribute("data-poke"));
    }, { timeout: 30000 }) // everyone has to be back on their feet first
    .toBe(true);
});

for (const width of [360, 390]) {
  test(`the trophy room fits ${width}px and tells each trophy's story`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto("/?tab=live");
    const season = page.getByTestId("season-stats");
    await season.getByRole("button", { name: "Trophy room" }).click();
    const room = page.getByRole("dialog", { name: "Trophy room" });
    await expect(room.getByTestId("trophy-cabinet").locator("canvas")).toHaveCount(1);
    await expect(room.getByTestId("trophy-story")).toContainText(/GW\d+/);
    await room.getByRole("button", { name: /Bench disaster/ }).click();
    await expect(room.getByTestId("trophy-story")).toContainText("sat and watched");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(room).toHaveCount(0);
    await expect(season.getByRole("button", { name: "Trophy room" })).toBeFocused();
  });
}

test("on the flat pitch the trophies still show, without 3D", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("fpl-pitch-view", "2d"));
  await page.goto("/?tab=live");
  await page.getByRole("button", { name: "Trophy room" }).click();
  const shelves = page.getByTestId("trophy-cabinet");
  await expect(shelves).toHaveAttribute("data-view", "flat");
  await expect(shelves.getByRole("button", { name: /Best week/ })).toBeVisible();
  await expect(shelves.locator("canvas")).toHaveCount(0);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("there is no shaking to offer", async ({ page }) => {
    await page.goto("/?tab=squad");
    await page.getByTestId("team-menu-button").click();
    await expect(page.getByRole("menuitemcheckbox", { name: /3D pitch/ })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Shake the players/ })).toHaveCount(0);
  });
});
