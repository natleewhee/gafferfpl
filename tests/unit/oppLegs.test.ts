import { test } from "node:test";
import assert from "node:assert/strict";
import { spokenLegs } from "@/lib/oppLegs";
import { liveLegs } from "@/lib/liveBlend";

test("the strip is spoken as team, home or away, and difficulty", () => {
  assert.equal(spokenLegs([{ label: "CHE (H)", fdr: 4 }]), "CHE home, difficulty 4");
  assert.equal(spokenLegs([{ label: "BOU (A)", fdr: null }]), "BOU away");
  assert.equal(spokenLegs([]), "no fixture");
});

test("a double gameweek is read as both fixtures", () => {
  assert.equal(
    spokenLegs([{ label: "CHE (H)", fdr: 4 }, { label: "BOU (A)", fdr: 2 }]),
    "CHE home, difficulty 4 and BOU away, difficulty 2",
  );
});

test("the live row gives one leg per fixture, each with its own difficulty", () => {
  assert.deepEqual(liveLegs({ opponent: null, fdrRating: null, otherOpponents: [] }), []);
  // a cached row from before the second-fixture fields existed must not crash the live pitch
  assert.deepEqual(liveLegs({ opponent: "CHE (H)", fdrRating: 4 }), [{ label: "CHE (H)", fdr: 4 }]);
  assert.deepEqual(liveLegs({ opponent: "CHE (H)", fdrRating: 4, otherOpponents: ["BOU (A)"], otherFdrRatings: [2] }), [
    { label: "CHE (H)", fdr: 4 },
    { label: "BOU (A)", fdr: 2 },
  ]);
  // an older payload without the second rating still shows the second fixture, uncoloured
  assert.deepEqual(liveLegs({ opponent: "CHE (H)", fdrRating: 4, otherOpponents: ["BOU (A)"] })[1], { label: "BOU (A)", fdr: null });
});
