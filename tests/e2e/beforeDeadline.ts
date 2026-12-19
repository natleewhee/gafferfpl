import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A day before the latest forecast's deadline. Tests about the pre-deadline Squad view (the
 * checklist, the page's length) pin the clock here, so they don't start failing the moment the
 * real deadline passes and the checklist hides (as on 19 Dec, GW16). */
export function beforeDeadline(): number {
  const dir = join(__dirname, "..", "..", "data", "forecast");
  const latest = readdirSync(dir)
    .filter((f) => /^gw\d+\.json$/.test(f))
    .sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5)))
    .pop()!;
  const deadline = JSON.parse(readFileSync(join(dir, latest), "utf8")).deadlineTime as string;
  return Date.parse(deadline) - 24 * 3600 * 1000;
}
