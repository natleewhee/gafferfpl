import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FPL_REFUSED_MESSAGE,
  INVALID_TEAM_ID_MESSAGE,
  TIMEOUT_MESSAGE,
  LINK_WITHOUT_ID_MESSAGE,
  cleanTeamIdInput,
  forecastErrorMessage,
  isValidTeamIdInput,
  rejectedInputHint,
} from "@/lib/forecastErrors";

test("a team ID is 1 to 9 digits with no leading zero", () => {
  for (const ok of ["1", "42", "1168513", "123456789"]) assert.equal(isValidTeamIdInput(ok), true, ok);
  for (const bad of ["", "0", "012", "1234567890", "12a", " 12", "1.5", "-3"]) {
    assert.equal(isValidTeamIdInput(bad), false, bad);
  }
});

test("404 names the team and says to check the ID", () => {
  const msg = forecastErrorMessage(404, "777");
  assert.match(msg, /no team with ID 777/);
  assert.match(msg, /Check the number/);
});

test("422 says the team has no squad yet and when to come back", () => {
  const msg = forecastErrorMessage(422, "777");
  assert.match(msg, /Team 777 has no squad recorded/);
  assert.match(msg, /Check back once the next gameweek finishes/);
});

test("503 says there is nothing to forecast yet and to retry", () => {
  const msg = forecastErrorMessage(503, "777");
  assert.match(msg, /first gameweek hasn't finished yet/);
  assert.match(msg, /Try again later/);
});

test("400 explains the ID format; other statuses ask for a retry", () => {
  assert.equal(forecastErrorMessage(400, "x"), INVALID_TEAM_ID_MESSAGE);
  assert.match(forecastErrorMessage(502, "1"), /Try again in a minute/);
});

test("504 and 500 are timeouts, not FPL's fault", () => {
  assert.equal(forecastErrorMessage(504, "1"), TIMEOUT_MESSAGE);
  assert.equal(forecastErrorMessage(500, "1"), TIMEOUT_MESSAGE);
});

test("a 404 that did not come from our function is not 'no such team'", () => {
  assert.doesNotMatch(forecastErrorMessage(404, "777", false), /no team with ID/);
  assert.match(forecastErrorMessage(404, "777", true), /no team with ID 777/);
});

test("pasting a FPL address or a padded ID gives the team ID", () => {
  assert.equal(cleanTeamIdInput("https://fantasy.premierleague.com/entry/1168513/event/10"), "1168513");
  assert.equal(cleanTeamIdInput(" 1168513 "), "1168513");
  assert.equal(cleanTeamIdInput("11a68"), "1168");
  assert.equal(cleanTeamIdInput("abc"), "");
});

test("an FPL refusal is named for what it is, whatever the status", () => {
  assert.equal(forecastErrorMessage(503, "1", true, true), FPL_REFUSED_MESSAGE);
  assert.match(FPL_REFUSED_MESSAGE, /^FPL is refusing requests from our server right now\. Try again in a few minutes\.$/);
  // without the flag a 503 keeps its old wording
  assert.match(forecastErrorMessage(503, "1", true, false), /first gameweek hasn't finished yet/);
});

test("a link that isn't a team's page is refused, not mistaken for a team", () => {
  for (const link of ["https://fantasy.premierleague.com/leagues/12345/standings/c", "https://fantasy.premierleague.com/my-team"]) {
    assert.equal(cleanTeamIdInput(link), "", link);
    assert.equal(rejectedInputHint(link), LINK_WITHOUT_ID_MESSAGE, link);
  }
  assert.equal(cleanTeamIdInput("https://gaffer.example/?team=2000001"), "2000001");
  assert.equal(rejectedInputHint("Alex"), INVALID_TEAM_ID_MESSAGE);
  for (const fine of ["", " ", "42", "https://fantasy.premierleague.com/entry/42/history"]) assert.equal(rejectedInputHint(fine), "", fine);
});
