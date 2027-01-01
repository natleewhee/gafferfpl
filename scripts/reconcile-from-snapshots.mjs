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
 * fixtures (with their stat lists emptied) are kept. The test reads the
 * snapshots itself, so the saved files are only a fallback. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));

/** Every finished, data-checked gameweek in `<root>/data` with both its frozen
 * `event-live` file and the team's picks, as reconciliation fixtures (the
 * shape scripts/capture-reconcile.mjs writes). tests/unit/reconcile.test.ts
 * calls this too, so each new finished week is checked without a refresh. */
export function fixturesFromSnapshots(root, teamId = "1168513") {
  const data = (...p) => join(root, "data", ...p);
  const latest = (dir) => {
    if (!existsSync(data(dir))) return null;
    const files = readdirSync(data(dir)).filter((f) => f.endsWith(".json")).sort();
    return files.length ? data(dir, files[files.length - 1]) : null;
  };
  const bootstrapPath = latest("bootstrap-static");
  const fixturesPath = latest("fixtures");
  if (!bootstrapPath || !fixturesPath) return [];
  const bootstrap = read(bootstrapPath);
  const allFixtures = read(fixturesPath).fixtures;
  const slim = {
    events: bootstrap.events.map(({ id, is_current, is_next, finished, data_checked, average_entry_score, deadline_time }) => ({
      id, is_current, is_next, finished, data_checked, average_entry_score, deadline_time,
    })),
    elements: bootstrap.elements.map(({ id, team, element_type, web_name, code }) => ({ id, team, element_type, web_name, code })),
    teams: bootstrap.teams.map(({ id, short_name }) => ({ id, short_name })),
  };
  const out = [];
  for (const ev of bootstrap.events) {
    if (!ev.finished || !ev.data_checked) continue;
    const livePath = data("event-live", `gw${ev.id}.json`);
    const picksPath = data(`picks-${teamId}`, `gw${ev.id}.json`);
    if (!existsSync(livePath) || !existsSync(picksPath)) continue;
    const live = read(livePath);
    const picks = read(picksPath);
    const squad = new Set(picks.picks.map((p) => p.element));
    // the squad's own rows: the week is finished and data-checked, so bonus is
    // final in each row and no other player's row changes the score
    const elements = live.elements.filter((e) => squad.has(e.id));
    const squadTeams = new Set(bootstrap.elements.filter((e) => squad.has(e.id)).map((e) => e.team));
    const fixtures = allFixtures
      .filter((f) => f.event === ev.id && (squadTeams.has(f.team_h) || squadTeams.has(f.team_a)))
      .map((f) => ({ ...f, stats: [] }));
    const bootstrapGw = { ...slim, elements: slim.elements.filter((e) => squad.has(e.id)) };
    out.push({ name: `gw${ev.id}-${teamId}.json`, fixture: { gameweek: ev.id, bootstrap: bootstrapGw, live: { elements }, fixtures, picks } });
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const teamId = process.argv[2] ?? "1168513";
  const root = join(import.meta.dirname, "..");
  const built = fixturesFromSnapshots(root, teamId);
  if (built.length === 0) {
    console.error("nothing to write: needs data/bootstrap-static/, data/fixtures/, event-live and picks snapshots");
    process.exit(1);
  }
  const dir = join(root, "tests", "fixtures", "reconcile");
  mkdirSync(dir, { recursive: true });
  for (const { name, fixture } of built) {
    writeFileSync(join(dir, name), JSON.stringify(fixture));
    const h = fixture.picks.entry_history ?? {};
    console.log(`gw${fixture.gameweek}: FPL points ${h.points}, hit ${h.event_transfers_cost}, chip ${fixture.picks.active_chip ?? "none"}`);
  }
  console.log(`wrote ${built.length} fixture(s) to tests/fixtures/reconcile`);
}
