import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/* The design rules in CODING_STANDARDS.md that a text search can hold. Each one undoes something this
 * app once had; the message says what to use instead. */

const ROOT = join(process.cwd(), "src", "app");
const files = (readdirSync(ROOT, { recursive: true }) as string[])
  .filter((f) => /\.(tsx|css)$/.test(f))
  .map((f) => ({ f, lines: readFileSync(join(ROOT, f), "utf8").split("\n") }));

const RULES: { name: string; bad: RegExp; instead: string; allow?: string[] }[] = [
  { name: "no gradient fills on controls", bad: /from-\[var\(--accent\)\]|linear-gradient\([^)]*var\(--accent\)/, instead: "flat var(--accent), or the 22% accent tint for a secondary choice" },
  { name: "no glowing text or buttons", bad: /text-shadow:[^;]*glow|shadow-\[[^\]]*accent-glow/, instead: "colour and weight; a glow means a player is in play" },
  { name: "sentence case", bad: /text-transform:\s*uppercase|["'` ]uppercase["'` ]|tracking-\[0\.1\d*em\]/, instead: ".card-title or .eyebrow", allow: ["DeadlineBanner.tsx"] },
  { name: "name what animates", bad: /transition-all|transition:\s*all/, instead: "transition-colors, transition-transform or transition-opacity" },
  { name: "full-height screens use dvh", bad: /min-h-screen|100vh/, instead: "min-h-dvh, which allows for the phone's own toolbars" },
];

for (const r of RULES)
  test(`design: ${r.name}`, () => {
    const hits = files
      .filter(({ f }) => !r.allow?.includes(f))
      .flatMap(({ f, lines }) => lines.flatMap((l, i) => (r.bad.test(l) ? [`${f}:${i + 1}`] : [])));
    assert.deepEqual(hits, [], `use ${r.instead}`);
  });

test("design: fields are 16px, or iPhone Safari zooms the page when one is tapped", () => {
  const css = files.find(({ f }) => f === "globals.css")!.lines.join("\n");
  assert.match(css, /select,\ninput,\ntextarea \{[^}]*font-size: 16px/);
});
