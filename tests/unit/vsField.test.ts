import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { LivePayload } from "../../src/lib/liveBlend.ts";
import { availableGroups, chooseGroup, nameMap, playsText, signedPct, signedPts, groupNoun, vsDelta, vsLine } from "../../src/lib/vsField.ts";

const here = dirname(fileURLToPath(import.meta.url));
const eoPayload = (): LivePayload => JSON.parse(readFileSync(join(here, "..", "e2e", "fixtures", "live-eo.json"), "utf8"));

test("signedPct rounds and uses a true minus", () => {
  assert.equal(signedPct(150), "+150%");
  assert.equal(signedPct(-95), "−95%");
  assert.equal(signedPct(-94.6), "−95%");
  assert.equal(signedPct(0.4), "0%");
  assert.equal(signedPct(-0.4), "0%"); // no "-0%"
  assert.equal(signedPct(12.5), "+13%");
});

test("signedPts keeps one decimal and never shows a signed zero", () => {
  assert.equal(signedPts(4), "+4.0");
  assert.equal(signedPts(-3.84), "−3.8");
  assert.equal(signedPts(0.04), "0.0");
  assert.equal(signedPts(-0.04), "0.0");
});

test("the comparison line reads You, then each group", () => {
  assert.equal(vsLine(52.4, [{ label: "Top 1k", average: 47.3 }, { label: "Overall", average: 41 }]), "You 52 · Top 1k 47.3 · Overall 41.0");
  assert.equal(vsLine(10, []), "You 10");
});

test("groups appear in switch order and only when present", () => {
  const p = eoPayload();
  assert.deepEqual(availableGroups(p.eoGroups).map((g) => g.id), ["top1k", "overall"]);
  assert.deepEqual(availableGroups({ overall: p.eoGroups!.overall }).map((g) => g.id), ["overall"]); // Top 1k absent
  assert.deepEqual(availableGroups(undefined), []);
  assert.deepEqual(availableGroups({}), []);
  const league = { ...p.eoGroups!.overall!, id: "league" as const, label: "Mates" };
  assert.deepEqual(availableGroups(p.eoGroups, league).map((g) => g.id), ["top1k", "overall", "league"]);
});

test("the saved group is used while it is on offer, else the first one", () => {
  assert.equal(chooseGroup("overall", ["top1k", "overall"]), "overall");
  assert.equal(chooseGroup("top1k", ["overall"]), "overall"); // Top 1k has gone away
  assert.equal(chooseGroup(null, ["top1k", "overall"]), "top1k");
  assert.equal(chooseGroup("nonsense", ["top1k"]), "top1k");
  assert.equal(chooseGroup("league", ["top1k", "overall"]), "top1k"); // league not loaded
  assert.equal(chooseGroup("top1k", []), null);
});

test("names come from the squad and the threats, and a group may add more", () => {
  const p = eoPayload();
  const names = nameMap(p);
  assert.equal(names[6], "Saka");
  assert.equal(names[101], "Salah");
  assert.equal(names[999], undefined);
  const withNames = nameMap(p, { ...p.eoGroups!.top1k!, names: { "999": "Odegaard", "6": "Wrong" } });
  assert.equal(withNames[999], "Odegaard");
  assert.equal(withNames[6], "Saka"); // my own squad wins
  const shared = nameMap({ ...p, eoGroups: { ...p.eoGroups, names: { "888": "Isak" } } });
  assert.equal(shared[888], "Isak"); // names sent with the groups cover players outside my fifteen
});

test("a player's timing: full time, playing now, or his kickoff", () => {
  const p = eoPayload();
  const now = Date.parse("2026-10-11T13:48:00Z"); // 21:48 in Singapore
  assert.equal(playsText(p, 102, now), "full time");
  assert.equal(playsText(p, 101, now), "plays 23:30");
  assert.equal(playsText(p, 101, Date.parse("2026-10-10T13:48:00Z")), "plays Tmr 23:30");
  assert.equal(playsText(p, 5, now), "playing now"); // Van Dijk, mid-match in the fixture
  assert.equal(playsText(p, 12345, now), null); // nothing known
});

test("the headline says how far ahead or behind the chosen group's average you are", () => {
  assert.deepEqual(vsDelta(50, 29.8, "top1k", "Top 1k"), { value: "+20.2", text: "pts ahead of the Top 1k average", sign: 1 });
  assert.deepEqual(vsDelta(12, 17, "overall", "Overall"), { value: "\u22125.0", text: "pts behind the overall average", sign: -1 });
  // a league is named as itself, without a stray "the"
  assert.deepEqual(vsDelta(40, 38, "league", "The Office"), { value: "+2.0", text: "pts ahead of the average in The Office", sign: 1 });
  // within half a tenth reads level, never a signed zero
  assert.deepEqual(vsDelta(30.04, 30, "top1k", "Top 1k"), { value: "0.0", text: "level with the Top 1k average", sign: 0 });
});

test("groups read naturally inside a sentence", () => {
  assert.equal(groupNoun("top1k", "Top 1k"), "the Top 1k");
  assert.equal(groupNoun("overall", "Overall"), "everyone");
  assert.equal(groupNoun("league", "The Office"), "The Office");
});
