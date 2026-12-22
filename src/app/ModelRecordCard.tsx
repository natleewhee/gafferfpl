import { Module } from "./PageChrome";
import { recordVerdict, type ModelRecord } from "@/lib/modelRecord";

const signed1 = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(Math.round(n * 10) / 10).toFixed(1)}`;
const signedInt = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(Math.round(n))}`;

/** Should you trust the picks above? How the model's projections have done against the baseline's,
 * week by week, on real points. */
export default function ModelRecordCard({ record }: { record: ModelRecord | null | undefined }) {
  if (!record) return null;
  const n = record.weeks.length;
  const scored = new Set(record.weeks.map((w) => w.gameweek));
  const missing: number[] = [];
  for (let g = 1; g < record.weeks[n - 1].gameweek; g++) if (!scored.has(g)) missing.push(g);
  const peak = Math.max(1, ...record.weeks.map((w) => Math.abs(w.delta)));
  const label = `Model minus baseline by gameweek: ${record.weeks.map((w) => `GW${w.gameweek} ${signedInt(w.delta)}`).join(", ")}`;
  return (
    <Module label={`Model track record · ${n} GW`}>
      <div data-testid="model-record" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          <div>
            <div
              className="stat text-2xl leading-none"
              style={{ color: record.perGw >= 0 ? "var(--up)" : "var(--down)" }}
              data-testid="model-record-pergw"
            >
              {signed1(record.perGw)}
            </div>
            <div className="eyebrow mt-1">pts / GW vs baseline</div>
          </div>
          <div>
            <div className="stat text-2xl leading-none text-ink" data-testid="model-record-wins">
              {record.wins}/{n}
            </div>
            <div className="eyebrow mt-1">weeks ahead</div>
          </div>
          <div className="text-xs text-ink-soft" data-testid="model-record-totals">
            <span className="font-mono text-ink">{Math.round(record.modelTotal)}</span> vs{" "}
            <span className="font-mono text-ink">{Math.round(record.baselineTotal)}</span> pts in all
          </div>
        </div>

        {/* one bar per scored week: up = the model's XI scored more, down = the baseline's did */}
        <div role="img" aria-label={label} className="flex h-12 items-center gap-[3px]" data-testid="model-record-bars">
          {record.weeks.map((w) => {
            const h = Math.max(2, Math.round((Math.abs(w.delta) / peak) * 22));
            return (
              <div key={w.gameweek} className="flex h-full flex-1 flex-col justify-center" title={`GW${w.gameweek} ${signedInt(w.delta)}`}>
                <div className="flex h-1/2 items-end">
                  {w.delta > 0 && <div className="w-full rounded-t-sm" style={{ height: h, background: "var(--up)" }} />}
                </div>
                <div className="flex h-1/2 items-start border-t border-line">
                  {w.delta < 0 && <div className="w-full rounded-b-sm" style={{ height: h, background: "var(--down)" }} />}
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex justify-between font-mono text-xs text-ink-faint" aria-hidden="true">
          <span>GW{record.weeks[0].gameweek}</span>
          <span>GW{record.weeks[n - 1].gameweek}</span>
        </div>
        {missing.length > 0 && (
          <p className="text-xs text-ink-faint" data-testid="model-record-missing">
            No prediction was saved for {missing.map((g) => `GW${g}`).join(", ")}.
          </p>
        )}

        <p className="text-xs text-ink-soft" data-testid="model-record-verdict">
          {recordVerdict(record)}
          {record.se != null && <> (±{record.se.toFixed(1)} pts/GW)</>}
        </p>
        <p className="text-xs leading-snug text-ink-faint">
          Each week the model and a simple baseline (scoring history, form and ICT) each pick a fresh 15
          (position quotas, max 3 per club, no budget, so both lean on premiums); their best XIs are scored
          on real points. No captain, transfers or hits: it tests the projections, not anyone&rsquo;s team.
        </p>
      </div>
    </Module>
  );
}
