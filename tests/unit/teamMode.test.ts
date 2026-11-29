import test from "node:test";
import assert from "node:assert/strict";
import { initialTeamMode, urlPicksHalf, weekStillPlaying } from "@/lib/teamMode";

const deadline = "2026-11-14T11:00:00Z";
const before = Date.parse(deadline) - 60_000;
const after = Date.parse(deadline) + 60_000;

test("opens on Next while the deadline is ahead and Now once it has passed", () => {
  assert.equal(initialTeamMode("", deadline, before), "next");
  assert.equal(initialTeamMode("", deadline, after), "now");
});

test("old ?tab=live and ?tab=squad links still pick their half", () => {
  assert.equal(initialTeamMode("?tab=live", deadline, before), "now");
  assert.equal(initialTeamMode("?tab=squad", deadline, after), "next");
  assert.equal(initialTeamMode("?tab=scenarios", deadline, before), "next");
});

test("no or unreadable deadline opens on Now", () => {
  assert.equal(initialTeamMode("", null, before), "now");
  assert.equal(initialTeamMode("", "soon", before), "now");
});

test("before next week's deadline, opens on Now while this week's games are still being played", () => {
  const lastKickoff = "2026-11-10T20:00:00Z"; // this week's last match
  const ko = Date.parse(lastKickoff);
  assert.equal(initialTeamMode("", deadline, ko - 3 * 86_400_000, lastKickoff), "now"); // games still to come
  assert.equal(initialTeamMode("", deadline, ko + 60 * 60_000, lastKickoff), "now"); // last match under way
  assert.equal(initialTeamMode("", deadline, ko + 151 * 60_000, lastKickoff), "next"); // all over
  assert.equal(initialTeamMode("", deadline, before, null), "next"); // no fixtures known: as before
  assert.equal(initialTeamMode("?tab=squad", deadline, ko, lastKickoff), "next"); // a link still decides
});

test("weekStillPlaying and urlPicksHalf", () => {
  assert.equal(weekStillPlaying("2026-11-10T20:00:00Z", Date.parse("2026-11-10T22:29:00Z")), true);
  assert.equal(weekStillPlaying("2026-11-10T20:00:00Z", Date.parse("2026-11-10T22:31:00Z")), false);
  assert.equal(weekStillPlaying(null, 0), false);
  assert.equal(urlPicksHalf("?tab=live"), true);
  assert.equal(urlPicksHalf("?tab=scenarios"), false);
});
