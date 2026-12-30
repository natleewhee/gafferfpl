import { test, expect } from "@playwright/test";
import { openFold } from "./folds";

/* The note under a league table says what the xP column is, in plain words. */

const OWNER = "1168513";
const ORIGIN = `http://localhost:${process.env.PW_PORT ?? 3123}`;

test("the note under the table explains xP without jargon", async ({ page, context }) => {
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
          entries: [{ entryId: 1168513, entryName: "Me FC", playerName: "Me", rank: 1, lastRank: 1, totalPoints: 700,
            eventPoints: 50, projectedXp: 60, chip: null, captainName: null, playersPlayed: 6, playersLive: 1, playersToPlay: 4 }],
        },
      }),
    }),
  );
  await page.goto("/?tab=leagues");
  await openFold(page, "league-note");
  const note = page.getByText(/^The xP column is this app’s own live projection/);
  await expect(note).toBeVisible();
  await expect(note).not.toContainText("decayed");
});
