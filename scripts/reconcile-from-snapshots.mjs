#!/usr/bin/env node
/* Builds the reconciliation fixtures for tests/unit/reconcile.test.ts from the
 * snapshots already committed under data/, with no network access:
 *
 *   node scripts/reconcile-from-snapshots.mjs [teamId]   (default 1168513)
 *
 * For every finished gameweek that has both a frozen `event-live` file and the
 * team's `picks` file, it writes tests/fixtures/reconcile/gwN-<teamId>.json in
 * the same shape as scripts/capture-reconcile.mjs. FPL's own score for the week
 * is in the picks file (`entry_history.points`).
 *
 * To keep the files small, only the fifteen's own players, live rows and
 * fixtures (with their stat lists emptied) are kept. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const teamId = process.argv[2] ?? "1168513";
const root = join(import.meta.dirname, "..");
const data = (...p) => join(root, "data", ...p);
const latest = (dir) => {
  const files = readdirSync(data(dir)).filter((f) => f.endsWith(".json")).sort();
  return files.length ? data(dir, files[files.length - 1]) : null;
};
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

const bootstrapPath = latest("bootstrap-static");
const fixturesPath = latest("fixtures");
if (!bootstrapPath || !fixturesPath) {
  console.error("needs data/bootstrap-static/ and data/fixtures/ snapshots");
  process.exit(1);
}
const bootstrap = read(bootstrapPath);
const allFixtures = read(fixturesPath).fixtures;
const slim = {
  events: bootstrap.events.map(({ id, is_current, is_next, finished, data_checked, average_entry_score, deadline_time }) => ({
    id, is_current, is_next, finished, data_checked, average_entry_score, deadline_time,
  })),
  elements: bootstrap.elements.map(({ id, team, element_type, web_name, code }) => ({ id, team, element_type, web_name, code })),
  teams: bootstrap.teams.map(({ id, short_name }) => ({ id, short_name })),
};

const out = join(root, "tests", "fixtures", "reconcile");
mkdirSync(out, { recursive: true });
const picksDir = `picks-${teamId}`;
let written = 0;
for (const ev of bootstrap.events) {
  if (!ev.finished || !ev.data_checked) continue;
  const livePath = data("event-live", `gw${ev.id}.json`);
  const picksPath = data(picksDir, `gw${ev.id}.json`);
  if (!existsSync(livePath) || !existsSync(picksPath)) continue;
  const live = read(livePath);
  const picks = read(picksPath);
  const fixtures = allFixtures.filter((f) => f.event === ev.id);
  const squad = new Set(picks.picks.map((p) => p.element));
  // the squad's own rows: the week is finished and data-checked, so bonus is
  // final in each row and no other player's row changes the score
  const elements = live.elements.filter((e) => squad.has(e.id));
  const squadTeams = new Set(bootstrap.elements.filter((e) => squad.has(e.id)).map((e) => e.team));
  const file = join(out, `gw${ev.id}-${teamId}.json`);
  const bootstrapGw = { ...slim, elements: slim.elements.filter((e) => squad.has(e.id)) };
  const ownFixtures = fixtures.filter((f) => squadTeams.has(f.team_h) || squadTeams.has(f.team_a)).map((f) => ({ ...f, stats: [] }));
  writeFileSync(file, JSON.stringify({ gameweek: ev.id, bootstrap: bootstrapGw, live: { elements }, fixtures: ownFixtures, picks }));
  written += 1;
  console.log(`gw${ev.id}: FPL points ${picks.entry_history?.points}, hit ${picks.entry_history?.event_transfers_cost}, chip ${picks.active_chip ?? "none"}`);
}
console.log(`wrote ${written} fixture(s) to tests/fixtures/reconcile`);
