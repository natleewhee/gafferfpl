# Backlog

Deferred, agreed-on work not yet scheduled into a PR.

## Direction (decided)

A tool for one manager making decisions about their own team: a planning view
before the deadline, a live view after it. Not a league product. Decided
against: league routes/invite links/league recaps, saving transfers for guests,
a deadline reminder push, and more share-card variants.

Still open from the last review:
- [x] Reconcile real finished gameweeks: all 18 so far (normal weeks, Wildcard,
  Bench Boost, Free Hit) match FPL to the point, built from the committed
  snapshots by `scripts/reconcile-from-snapshots.mjs`.
- [ ] Still unseen: a week with a hit and a double gameweek (none in the
  owner's season yet). `tests/unit/reconcile.test.ts` now builds every
  finished week from the snapshots itself, so the first PR after one lands
  checks it, and the hit week settles whether FPL's `points` is gross or net.
- [ ] Whether the par line (the gameweek average) is net or gross of hits;
  until known, the band compares the gross projection.
- [ ] Postponed after kickoff: blank gameweeks and matches postponed before
  kickoff are handled in `liveBlend.ts` (the club counts as not played); a
  match called off after it has started is not.
- [ ] A stale or failed FPL response shows the last good data with its age;
  the season-rollover case (no current gameweek) is not handled specially.
- [x] Free Hit week plans from the squad that comes back
  (`compute_forecast.squad_after_free_hit`, guests too): after the GW18 Free
  Hit, the GW19 forecast holds the GW17 squad.
- [x] Price-change watch (risers/fallers) from FPL's own projection fields
  (`price_change_percent`, `price_change_hourly_rate`,
  `price_change_projections`), which every bootstrap snapshot now carries.
- [x] Flag suspension and loan-ban risk from `scout_risks` (shown in the
  digest, and counted in the projection: `engine.features.ban_risk`,
  `loan_ruled_out`).
- [x] A guest's par line and rank during a live week: both come from the
  manager's finished weeks (median margin over the average, and the rank fit),
  not from next week's forecast, so they hold for the week being played.

## Tried and left out (1 Jan 2027)

- **Centring home advantage.** The model gives home sides x1.15 and away sides
  x1.0, so the average fixture reads 7.5% high. Scaling it back did not improve
  the error or the picked XIs in 2023-24 to 2026-27, so it stays.
- **Dropping missed matches for players who are still injured or doubtful.**
  It helps once a player is fit and hurts before that (`available_matches` in
  `scripts/minutes_model.py`).

- **Correcting the projections by position.** The frozen forecasts run 0.29 hot
  for midfielders and 0.21 cold for defenders (GW3-18, regular starters, both
  over 2 standard errors). A correction learnt only from earlier weeks cut the
  per-player error (2.32 to 2.28) but its picked XIs scored less (651 to 614-628
  over GW6-18), so the track record card reports the lean and the model keeps
  its numbers.
- **Blending the model with FPL's `ep_next`.** Over GW16-18 no blend beat the
  model's own picks (model XIs 183 points, FPL's 151). The track record now
  scores FPL's projection beside the model's, so this can be looked at again
  with more weeks.

## 3D players for all players (in progress)

Built: club kit table, Wikidata height lookup, the loader with overrides and a neutral
fallback, and the `/appearance` review page. Still to do, in this order:
- [ ] Run `scripts/ingest_heights.py` and read the match rate (I could not reach Wikidata
  from the build sandbox, so the real rate is unknown).
- [ ] Skin tone and hair colour measured from each official headshot, checked against the
  15 hand-set players first. Measuring only: a suggestion, never final until checked.
- [ ] Hair style, last, from photo shapes plus your corrections ("bald" and "beard" as
  their own options). Needs a decision on how it is read (shape rules or a model).

## Design/quality skills to run next (from the impeccable/taste-skill/ui-ux-pro-max/compound-engineering review)

Evaluated four external skill/plugin repos against fplforecast's current state (already run: impeccable's `detect` audit, `animate`, `colorize`, `typeset`, `layout`, `delight`, `critique`).

- [x] **impeccable `harden`** — done (stale-response race in LeaguesPage, note-field maxlength).
- [x] **impeccable `adapt`** — done (Carousel touch targets below 44×44px).
- [x] **impeccable `polish`** — done (Dropdown lost keyboard focus on close).

Skip, with reasons:
- **taste-skill** (Leonxlnx) — same mission as impeccable (stop generic AI-looking UI), same target surface. Redundant with passes already run; risk of conflicting rules, not new findings.
- **ui-ux-pro-max-skill** — built for generating a design system from scratch (palettes/fonts/79 styles) for new products. fplforecast already has an established "match-centre HUD" identity; running this risks replacing it, which impeccable's own typeset checklist explicitly warns against.
- **compound-engineering-plugin** (EveryInc) — not a UI/UX skill; it's a planning/review/knowledge-capture workflow (`/ce-plan`, `/ce-code-review`, `/ce-compound`). Kept just the `docs/solutions/` knowledge-capture idea (see `docs/solutions/`), skipped the plugin itself — too much workflow overhead for a single-maintainer app.

## Benchmark vs. major FPL third-party tools

Compared fplforecast against Fantasy Football Scout, LiveFPL, FPL Review, and Fantasy Football Fix — the established players in this space. **Could not verify against the live sites**: this sandbox's network egress blocks all of them (same block that covers fantasy.premierleague.com), so this is from general knowledge of their long-standing, well-documented feature sets, not a fresh look. Flagging that explicitly rather than presenting it as verified.

Where fplforecast already has real parity (a lot of what FPL Review/Fantasy Football Fix charge a subscription for): multi-gameweek xP projections, an ILP transfer/chip optimizer with wildcard/free-hit horizon selection, a live match tracker with a par-score line, mini-league live standings, and a running model-vs-baseline track record. That's a stronger planning core than most of these tools ship for free.

Gaps worth knowing about, ranked by value or built where the fix was genuinely small:

- [x] **Ownership % in the transfer search** — LiveFPL/Scout both foreground "% owned" as a differential-vs-template signal, and fplforecast's own `bootstrap-static` snapshot already carries `selected_by_percent` per player (compute_forecast.py was already piping it into `pool`, just never into the plain player list TransferForm searches, and never rendered anywhere). Built: now shows next to price in the "In" search results.
- [x] **A live overall-rank estimate** -- done (personal rank-calibration fit, surfaced in the live tracker).
- **Skipped, deliberately**: forums/community discussion, captaincy polls, article-driven pundit advice. This is a single-manager tool, not a media site — a social/content layer is out of scope, not a gap.

## Done

- [x] Tests for the API routes that call FPL (`tests/unit/apiRoutes.test.ts`
  covers live, recap, league, league/squad and photo).
- [x] Put the 3D layer into the Squad pitch behind a 2D/3D switch
  (`src/app/Pitch.tsx`, `ViewSwitch` in `src/app/pitch3d/Pitch3D.tsx`).
- [x] A visible "why" for the model's numbers: `PlayerBreakdownSheet` shows
  the forecast's components.
