import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRecapVsField, finalMultipliers, recapCaptainLine, recapVsHeadline, type RecapVsInputs } from "../../src/lib/recapVsField.ts";

// a small gameweek: 1 = my captain who did not play, 2 = vice, 3 = starter, 4 = starter who did not play,
// 5 = bench player auto-subbed on, 9 = a player I don't own that the Top 1k loved
const base = (): RecapVsInputs => ({
  picks: {
    picks: [
      { element: 1, position: 1, multiplier: 2, is_captain: true, is_vice_captain: false },
      { element: 2, position: 2, multiplier: 1, is_captain: false, is_vice_captain: true },
      { element: 3, position: 3, multiplier: 1, is_captain: false },
      { element: 4, position: 4, multiplier: 1, is_captain: false },
      { element: 5, position: 12, multiplier: 0, is_captain: false },
    ],
    automatic_subs: [{ element_in: 5, element_out: 4 }],
  },
  rawPoints: { 1: 0, 2: 6, 3: 2, 4: 0, 5: 5, 9: 12 },
  minutes: { 1: 0, 2: 90, 3: 90, 4: 0, 5: 90, 9: 90 },
  names: { 1: "Jackson", 2: "Saka", 3: "Raya", 4: "Gabriel", 5: "Mbeumo", 9: "Haaland" },
  hit: 4,
  group: { label: "Top 1k", n: 1000, eo: { "2": 50, "3": 100, "9": 180, "1": 10 }, captainPct: { "9": 80, "1": 5 }, avgHit: 0.5 },
});

test("multipliers follow what happened: the vice takes the armband and the auto-sub comes on", () => {
  assert.deepEqual(finalMultipliers(base().picks, base().minutes), { 1: 0, 2: 2, 3: 1, 4: 0, 5: 1 });
});

test("the captain keeps the armband when he played, even for 0 points", () => {
  const i = base();
  i.minutes[1] = 30;
  assert.equal(finalMultipliers(i.picks, i.minutes)[1], 2);
  assert.equal(finalMultipliers(i.picks, i.minutes)[2], 1);
});

test("the effects add up to the gap, and the biggest gains and losses come first", () => {
  const v = buildRecapVsField(base());
  // me: Saka 6×2 + Raya 2 + Mbeumo 5 = 19, less a 4-point hit
  assert.equal(v.me, 15);
  // Top 1k: Saka 6×0.5 + Raya 2×1 + Haaland 12×1.8 = 26.6, less 0.5
  assert.equal(v.average, 26.1);
  const sum = [...v.gained, ...v.lost].reduce((s, l) => s + l.effect, 0);
  assert.ok(Math.abs(sum - (19 - 26.6)) < 0.11, `effects ${sum}`);
  assert.deepEqual(v.gained.map((l) => [l.name, l.effect]), [["Saka", 9], ["Mbeumo", 5]]);
  assert.deepEqual(v.lost.map((l) => [l.name, l.effect]), [["Haaland", -21.6]]);
  // a player with no points moves nothing and is not listed (Raya: 2 × (1 − 1) = 0)
  assert.ok(![...v.gained, ...v.lost].some((l) => l.name === "Raya" || l.name === "Jackson"));
});

test("captain line: theirs, and mine as it played out", () => {
  const v = buildRecapVsField(base());
  assert.deepEqual(v.captain, { mine: "Saka", theirs: "Haaland", theirsPct: 80, minePct: 0 });
  assert.equal(recapCaptainLine(v), "Top 1k captained Haaland (80%). You had Saka (0%).");
  assert.equal(
    recapCaptainLine({ label: "Top 1k", captain: { mine: "Haaland", theirs: "Haaland", theirsPct: 40, minePct: 40 } }),
    "You were with 40% of the Top 1k on Haaland.",
  );
  // no captain numbers in the snapshot: no line
  const i = base();
  delete i.group.captainPct;
  assert.equal(buildRecapVsField(i).captain, null);
});

test("headline", () => {
  assert.deepEqual(recapVsHeadline({ me: 15, average: 26.1, label: "Top 1k" }), { value: "−11.1", text: "pts behind the Top 1k average", sign: -1 });
  assert.deepEqual(recapVsHeadline({ me: 50, average: 29.8, label: "Top 1k" }), { value: "+20.2", text: "pts ahead of the Top 1k average", sign: 1 });
  assert.deepEqual(recapVsHeadline({ me: 30, average: 30.04, label: "Top 1k" }), { value: "0.0", text: "level with the Top 1k average", sign: 0 });
});

test("multipliers FPL has already finalised are left alone, Triple Captain included", () => {
  // FPL's finished-week picks with the armband already on the vice
  const done = base();
  done.picks.picks[0].multiplier = 0;
  done.picks.picks[1].multiplier = 2;
  assert.deepEqual(finalMultipliers(done.picks, done.minutes), { 1: 0, 2: 2, 3: 1, 4: 0, 5: 1 });
  // Triple Captain, already moved: the vice keeps 3
  const tcDone = base();
  tcDone.picks.active_chip = "3xc";
  tcDone.picks.picks[0].multiplier = 0;
  tcDone.picks.picks[1].multiplier = 3;
  assert.equal(finalMultipliers(tcDone.picks, tcDone.minutes)[2], 3);
  // Triple Captain, not yet moved: the vice gets 3, not 2
  const tc = base();
  tc.picks.active_chip = "3xc";
  tc.picks.picks[0].multiplier = 3;
  assert.equal(finalMultipliers(tc.picks, tc.minutes)[2], 3);
  // auto-subs already applied by FPL (sub on 1, starter on 0): unchanged
  const subbed = base();
  subbed.picks.picks[3].multiplier = 0;
  subbed.picks.picks[4].multiplier = 1;
  assert.deepEqual(finalMultipliers(subbed.picks, subbed.minutes), { 1: 0, 2: 2, 3: 1, 4: 0, 5: 1 });
});

test("the hit travels with the numbers", () => {
  assert.equal(buildRecapVsField(base()).hit, 4);
});
