import { test } from "node:test";
import assert from "node:assert/strict";
import { ageText, clockTime, countdown, describeAge, forecastAgeHours } from "../../src/lib/time.ts";

const NOW = Date.parse("2026-10-17T12:00:00Z");

test("countdown reads in the largest sensible units", () => {
  assert.equal(countdown("2026-10-19T14:30:00Z", NOW), "2d 2h");
  assert.equal(countdown("2026-10-17T15:05:00Z", NOW), "3h 5m");
  assert.equal(countdown("2026-10-17T12:09:00Z", NOW), "9m");
  assert.equal(countdown("2026-10-17T11:00:00Z", NOW), "deadline passed");
});

test("forecast age: hours, then days from 48h, and bad dates give null", () => {
  assert.equal(forecastAgeHours("2026-10-17T00:00:00Z", NOW), 12);
  assert.equal(forecastAgeHours("not a date", NOW), null);
  assert.equal(describeAge(12.9), "12 hours");
  assert.equal(describeAge(49), "2 days");
});

test("ageText and clockTime handle the edges", () => {
  assert.equal(ageText(10_000), "just now");
  assert.equal(ageText(3 * 60_000), "3 min ago");
  assert.equal(clockTime(null), "—");
  assert.equal(clockTime("nonsense"), "—");
  assert.ok(clockTime("2026-10-17T12:00:00Z").length > 3);
});

test("every date and time is said in SGT, 24-hour, one style", async () => {
  const { sgDayTime, sgDateTime } = await import("../../src/lib/time.ts");
  const iso = "2026-11-21T11:00:00Z"; // 19:00 in Singapore
  assert.equal(clockTime(iso), "19:00");
  assert.equal(sgDayTime(iso), "Sat 19:00");
  assert.equal(sgDateTime(iso), "21 Nov, 19:00 SGT");
  assert.equal(sgDayTime(null), "—");
  assert.equal(sgDateTime("nonsense"), "—");
});

test("a kickoff label says the day unless it is today, in SGT", async () => {
  const { kickoffShort } = await import("@/lib/time");
  // Saturday 28 Nov, 21:48 SGT (13:48 UTC), as on Nat's screen
  const now = Date.parse("2026-11-28T13:48:00Z");
  assert.equal(kickoffShort("2026-11-28T14:05:00Z", now), "22:05", "later today: the time alone");
  assert.equal(kickoffShort("2026-11-28T16:30:00Z", now), "Sun 00:30", "00:30 SGT is after midnight: tomorrow, named by its weekday");
  assert.equal(kickoffShort("2026-11-29T12:00:00Z", now), "Sun 20:00");
  assert.equal(kickoffShort("2026-11-30T17:30:00Z", now), "Tue 01:30", "the day after tomorrow and later this week: the weekday");
  assert.equal(kickoffShort("2026-12-06T12:00:00Z", now), "6 Dec 20:00", "a week or more away: the date");
  assert.equal(kickoffShort("2026-11-28T15:59:00Z", now), "23:59");
  assert.equal(kickoffShort("2026-11-28T16:00:00Z", now), "Sun 00:00", "midnight SGT is 16:00 UTC");
  assert.equal(kickoffShort(null, now), "—");
});


test("the deadline's day follows the SGT calendar: today, tonight (small hours), tomorrow", async () => {
  const { deadlineDayWord } = await import("@/lib/time");
  const wed0200 = "2026-12-29T18:00:00Z"; // Wed 30 Dec 02:00 SGT
  assert.equal(deadlineDayWord(wed0200, Date.parse("2026-12-28T19:00:00Z")), "tomorrow", "Tue 03:00: a calendar day away, not 'today'");
  assert.equal(deadlineDayWord(wed0200, Date.parse("2026-12-29T13:00:00Z")), "tonight", "Tue 21:00: it is tonight");
  assert.equal(deadlineDayWord(wed0200, Date.parse("2026-12-29T16:30:00Z")), "today", "Wed 00:30: today");
  const sat1830 = "2027-01-02T10:30:00Z"; // Sat 18:30 SGT
  assert.equal(deadlineDayWord(sat1830, Date.parse("2027-01-01T13:00:00Z")), "tomorrow", "Fri 21:00: an evening deadline tomorrow");
  assert.equal(deadlineDayWord(sat1830, Date.parse("2026-12-31T13:00:00Z")), null, "two days out: no word");
  const wed0000 = "2026-12-29T16:00:00Z"; // Wed 30 Dec 00:00 SGT
  assert.equal(deadlineDayWord(wed0000, Date.parse("2026-12-29T03:59:00Z")), "tomorrow", "Tue 11:59: still the morning");
  assert.equal(deadlineDayWord(wed0000, Date.parse("2026-12-29T04:00:00Z")), "tonight", "Tue 12:00: a midnight deadline is tonight");
  const wed0559 = "2026-12-29T21:59:00Z"; // Wed 05:59 SGT
  const wed0600 = "2026-12-29T22:00:00Z"; // Wed 06:00 SGT
  assert.equal(deadlineDayWord(wed0559, Date.parse("2026-12-29T13:00:00Z")), "tonight", "05:59 still counts as tonight");
  assert.equal(deadlineDayWord(wed0600, Date.parse("2026-12-29T13:00:00Z")), "tomorrow", "06:00 is tomorrow morning");
});
