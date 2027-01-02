# Coding standards

What a change here is held to. Short on purpose: a rule is listed only if it has been broken before or
can't be seen from the code. Types, lint and tests already cover the rest.

## Code: the smallest complete change

1. Does it need to exist? This is a tool for deciding, and the screens were cut once for being too long.
   Prefer removing or folding something over adding a card.
2. Reuse first: `Fold` and `FoldArrow` (`src/app/Fold.tsx`) for anything that opens, `BottomSheet`,
   `Delta`, `Dropdown`, `src/lib/time.ts` for dates (Singapore time).
3. No new dependency for a few lines, and no option or wrapper nobody asked for.
4. Before deleting, search `src`, `engine`, `scripts`, `api` and `tests` for the name, in full.
5. Fix a bug in the shared function, after checking every caller.
6. New logic with a branch leaves one test that fails without it. Never cut input checks, error handling,
   security or accessibility to make a change smaller.
7. A forecast or advice change needs a replay against past gameweeks, not an argument. `BACKLOG.md` lists
   what was tried and rejected.

## Design

- **One solid control per screen:** the main tab bar. Every other choice (Now/Next, sections, gameweeks,
  Photos/Shirts) uses `--chosen`, a soft accent tint. A main action button is flat `--accent` with `--bg-0` text.
- **Colour means something:** green is up or good, amber is down, red is danger, cyan is the model and what
  is selected. A glow means a player is in play. Never colour alone: keep the sign, word or icon.
- **Headings are sentence case** in the reading face: `.card-title` for a card, `.eyebrow` for a label on a
  row, a fold or a number. Mono is for numbers. Heading levels don't skip.
- **Cards and rows that open** have `FoldArrow` before the title, with the answer visible while closed. `Note`
  (an explanation) has its ⓘ instead; menus and "N earlier" keep a trailing arrow.
- **Touch:** 44px tap area (`.hit-44` when it must look smaller), 16px text in fields.
- **Motion** shows a change; it uses transform or opacity and stops under `prefers-reduced-motion`.
- **Text** is 14px. Chips and short table figures go down to 12px; pitch tags have their own sizes.
- Emoji stay where they are the content (trophies, match events), not as icons for controls.

`tests/unit/designRules.test.ts` checks the ones a text search can.

## Reviewing a change

Two separate passes, reported separately, so a tidy change that does the wrong thing still shows up:

1. **Standards:** does it follow this file? Quote the rule and the line.
2. **Spec:** does it do what the pull request says, all of it and nothing extra?

Every finding needs a concrete case ("this input gives this wrong result"). No case, no finding.
