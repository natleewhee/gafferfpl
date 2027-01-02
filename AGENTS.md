<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Working in this repo

FPL decision tool: Next.js app in `src/`, Python forecast in `engine/`, `scripts/` and `api/`. `README.md` has
the map. Read `CODING_STANDARDS.md` before changing code or a screen, and `BACKLOG.md` before proposing a feature
or a model change: it lists what was decided against and what was tried and failed.

| To check | Run | Notes |
|---|---|---|
| Types, lint | `npm run typecheck`, `npm run lint` | |
| App logic | `npm run test:unit` | seconds |
| Forecast | `python -m pytest -q` | needs `pip install -r requirements.txt && pip install -e .` |
| Screens | `npm run test:e2e -- <file>` | builds first, unless a server is already on port 3123: it tests that one, so stop it. Run the files you touched, then all once at the end |

When something fails:

- **A test you didn't touch:** many read the newest `data/forecast/gwNN.json`, which a nightly job replaces. Run
  that test on `main`. If it fails there too, fix the test's assumption about the data, in its own commit.
- **Every screen is unstyled or a 500:** an old `next start` is serving a new build. Stop it and start again.
- **FPL can't be reached:** expected in a sandbox. Use the recorded payloads in `tests/e2e/fixtures/`.
- **A browser test times out on the 3D pitch:** set `fpl-pitch-view` to `2d` and `__gafferSkipFrameCheck`, as
  `tests/e2e/app.spec.ts` does.

Files under `data/` are written by scripts, most of them nightly, so don't edit them by hand. The exceptions are
`data/overrides/`, `data/kits.json` and `data/appearance/overrides.json`.
