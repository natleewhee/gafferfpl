/** What a player whose match is under way should still add to the points FPL already shows for him.
 *
 * FPL's live points aren't a running total of finished business: they hold the appearance points (1,
 * then 2 from 60 minutes), a clean sheet from 60 minutes that a goal takes away, and the bonus as it
 * stands. Fading the whole forecast by the time left counted those twice, and kept an unused
 * substitute on his full forecast until the final whistle. Each part is worked out on its own here. */

import type { LiveElement } from "@/lib/liveBlend";

const MATCH_MINUTES = 90;
const CLEAN_SHEET_POINTS: Record<number, number> = { 1: 4, 2: 4, 3: 1, 4: 0 };

/* GW4-18 of 2026/27 (data/event-live), players who had started at least 60% of the last five:
 * 2,528 starts, 95% reached 60 minutes; 767 games not started, 42% came on, for 21 minutes on average. */
const STARTER_REACHES_60 = 0.95;
const SUB_COMES_ON = 0.42;
const SUB_SHARE_OF_MATCH = 0.12;
/** Substitutes rarely come on before this, so until then an unused one's chance hasn't shrunk. */
const SUBS_START = 60;
/** FPL's minutes can lag the kickoff: until this, 0 minutes doesn't mean he isn't starting. */
const LINEUP_KNOWN = 5;

/** Still-to-play fraction of a 90-minute match. Stoppage time clamps to 0. */
export function decayFactor(minute: number): number {
  return Math.max(0, (MATCH_MINUTES - minute) / MATCH_MINUTES);
}

/** Points still to come (below 0 when a clean sheet or bonus he already shows is likely to go) from the
 * match under way. `components` is the forecast for that one match. */
export function inPlayRemaining(el: LiveElement | undefined, components: Record<string, number>): number {
  const minutes = el?.legMinutes ?? el?.minutes ?? 0;
  const clock = Math.max(el?.clock ?? minutes, minutes);
  const left = decayFactor(clock);
  const { appearance = 0, cleanSheet = 0, bonus = 0, ...rest } = components;
  const rates = Object.values(rest).reduce((s, v) => s + v, 0);

  if (minutes === 0) {
    if (clock < LINEUP_KNOWN) return (appearance + cleanSheet + bonus + rates) * left;
    const chance = Math.min(1, (MATCH_MINUTES - clock) / (MATCH_MINUTES - SUBS_START));
    return Math.max(0, chance) * (Math.min(appearance, SUB_COMES_ON) + (rates + bonus) * SUB_SHARE_OF_MATCH);
  }

  // He is on the pitch, which the forecast only thought likely: undo that doubt (2 appearance points = certain).
  const sure = appearance > 0 ? 1 / Math.min(1, Math.max(0.5, appearance / 2)) : 1;
  const canReach60 = minutes < 60 && minutes + MATCH_MINUTES - clock >= 60;
  const reaches60 = minutes >= 60 ? 1 : canReach60 ? STARTER_REACHES_60 + (1 - STARTER_REACHES_60) * (minutes / 60) : 0;
  const shown = (id: string) => (el?.breakdown ?? []).find((b) => b.identifier === id)?.points ?? 0;

  let total = rates * sure * left;
  if (minutes < 60 && appearance > 0) total += reaches60; // the second appearance point
  // the bonus he shows now counts for more as the match runs out
  total += (bonus * sure - ((el?.legs ?? 1) > 1 ? 0 : shown("bonus"))) * left;

  const worth = CLEAN_SHEET_POINTS[el?.elementType ?? 0];
  if ((el?.goalsConceded ?? 0) === 0) {
    if (worth == null) total += cleanSheet * left;
    else if (worth > 0) {
      const wholeMatch = Math.min(0.9, (cleanSheet * sure) / worth); // chance of 90 minutes without conceding
      const holds = wholeMatch ** left;
      total += worth * (reaches60 * holds - (minutes >= 60 ? 1 : 0));
    }
  }
  return total;
}
