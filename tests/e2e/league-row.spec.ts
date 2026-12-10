import { test, expect } from "@playwright/test";

/* A league row's status line ("C: Haaland · 6 played · 1 live · 4 to play") wraps instead of cutting
 * off the counts, at the narrowest phone width. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test("the played / live / to play counts are never cut, even next to a long captain name", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  const row = (entryId: number, rank: number, entryName: string, captainName: string | null, chip: string | null = null) => ({
    entryId, entryName, playerName: `Manager ${rank}`, rank, lastRank: rank + 1, totalPoints: 700 - rank, eventPoints: 50, projectedXp: 60,
    chip, captainName, playersPlayed: 6, playersLive: 1, playersToPlay: 4,
  });
  await page.route(/\/api\/league(\?|$)/, (r) =>
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        gameweek: 11,
        leagues: [{ leagueId: 1, leagueName: "Mates" }],
        league: {
          leagueId: 1, leagueName: "Mates", myEntryId: 1168513, myRank: 2, totalEntries: 2, totalEntriesIsFloor: false, appendedEntryId: null,
          entries: [row(100, 1, "Top Dog FC", "Alexander-Arnold Featherstonehaugh-Smythe"), row(1168513, 2, "Me And My Very Long Team Name United", null, "TC")],
        },
      }),
    }),
  );
  await page.goto("/?tab=leagues");
  const status = page.getByTestId("league-row-status").first();
  await expect(status).toContainText("4 to play");
  // no part of the line runs past the row's cell
  const { parts, captainCut } = await status.evaluate((el) => {
    const line = el.getBoundingClientRect();
    const captain = el.firstElementChild as HTMLElement;
    return {
      parts: [...el.querySelectorAll("[data-part]")].map((p) => p.getBoundingClientRect().right - line.right),
      // a captain name too long for the row is cut with an ellipsis, on its own, inside the line
      captainCut: captain.scrollWidth > captain.clientWidth && captain.getBoundingClientRect().right <= line.right + 0.5,
    };
  });
  expect(parts).toHaveLength(3);
  for (const o of parts) expect(o).toBeLessThanOrEqual(0.5);
  expect(captainCut).toBe(true);
  // the whole counts phrase is on screen, not clipped by the row
  await expect(status.getByText("to play")).toBeInViewport();
});

test("a long team name is cut on its own, and the YOU and chip badges stay in the row", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await context.addCookies([{ name: "fpl_team_id", value: OWNER, url: ORIGIN }]);
  await page.route("**/api/live*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/api/recap*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route(/\/api\/league(\?|$)/, (r) =>
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        gameweek: 11,
        leagues: [{ leagueId: 1, leagueName: "Mates" }],
        league: {
          leagueId: 1, leagueName: "Mates", myEntryId: 1168513, myRank: 1, totalEntries: 1, totalEntriesIsFloor: false, appendedEntryId: null,
          entries: [{ entryId: 1168513, entryName: "Me And My Very Long Team Name United", playerName: "Me", rank: 1, lastRank: 1, totalPoints: 700,
            eventPoints: 50, projectedXp: 60, chip: "TC", captainName: null, playersPlayed: 6, playersLive: 1, playersToPlay: 4 }],
        },
      }),
    }),
  );
  await page.goto("/?tab=leagues");
  const line = page.getByTestId("league-row-name").first();
  await expect(line).toContainText("YOU");
  const r = await line.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const [name, ...badges] = [...el.children] as HTMLElement[];
    return {
      nameCut: name.scrollWidth > name.clientWidth,
      badgesInside: badges.map((b) => b.getBoundingClientRect().right <= box.right + 0.5 && b.getBoundingClientRect().width > 10),
    };
  });
  expect(r.nameCut).toBe(true);
  expect(r.badgesInside).toEqual([true, true]);
});
