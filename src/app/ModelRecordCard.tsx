import { Module } from "./PageChrome";
import { BIAS_MIN_MINUTES, recordVerdict, type ModelRecord } from "@/lib/modelRecord";

const POS_PLURAL: Record<string, string> = { GKP: "Goalkeepers", DEF: "Defenders", MID: "Midfielders", FWD: "Forwards" };
const POS_ONE: Record<string, string> = { GKP: "goalkeeper", DEF: "defender", MID: "midfielder", FWD: "forward" };

const signed1 = (n: number) => {
  // round first, so −0.02 reads 0.0, not −0.0
  const r = Math.round(n * 10) / 10;
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(1)}`;
};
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
        {record.vsFpl && (
          // the baseline is a low bar; FPL's own projection is the one most managers read
          <p className="text-xs text-ink-soft" data-testid="model-record-vs-fpl">
            Against FPL&rsquo;s own projection, picked the same way:{" "}
            <span className="font-mono text-ink" style={{ color: record.vsFpl.perGw >= 0 ? "var(--up)" : "var(--down)" }}>
              {signed1(record.vsFpl.perGw)}
            </span>{" "}
            pts/GW, ahead {record.vsFpl.wins} of {record.vsFpl.weeks} {record.vsFpl.weeks === 1 ? "week" : "weeks"}
            {record.vsFpl.weeks < 4 ? ". Too few weeks to judge yet." : record.vsFpl.se != null ? ` (±${record.vsFpl.se.toFixed(1)}).` : "."}
          </p>
        )}
        {record.bias && record.bias.length > 0 && (
          <div data-testid="model-record-bias">
            <p className="text-xs text-ink-soft">
              Actual minus projected points per gameweek, for players who played {BIAS_MIN_MINUTES}+ minutes the week
              before:
            </p>
            <ul className="mt-1 grid grid-cols-4 gap-1 text-center">
              {record.bias.map((b) => {
                // more than two standard errors from zero counts as a real lean, not noise
                const real = Math.abs(b.bias) > 2 * b.se;
                return (
                  <li
                    key={b.position}
                    className="rounded-md border border-line py-1"
                    data-testid={`model-record-bias-${b.position}`}
                    aria-label={`${POS_PLURAL[b.position]}: ${signed1(b.bias)} points per gameweek against projection, ${b.n} player-gameweeks${real ? "" : ", within noise"}`}
                  >
                    <div className="font-mono text-xs text-ink-faint">{b.position}</div>
                    <div className="font-mono text-sm font-semibold" style={{ color: real ? "var(--warn)" : "var(--ink-soft)" }}>
                      {signed1(b.bias)}
                    </div>
                  </li>
                );
              })}
            </ul>
            {(() => {
              const worst = [...record.bias].filter((b) => Math.abs(b.bias) > 2 * b.se).sort((a, b) => Math.abs(b.bias) - Math.abs(a.bias))[0];
              return worst ? (
                <p className="mt-1 text-xs text-ink-soft" data-testid="model-record-bias-takeaway">
                  {POS_PLURAL[worst.position]} have scored {Math.abs(worst.bias).toFixed(1)} {worst.bias < 0 ? "less" : "more"} than
                  projected ({worst.actual.toFixed(1)} vs {worst.projected.toFixed(1)}, {worst.n} player-gameweeks). It cancels
                  out between two {POS_PLURAL[worst.position].toLowerCase()}; it matters when the model{" "}
                  {worst.bias < 0 ? "prefers" : "passes over"} a {POS_ONE[worst.position]} for another position by less than half a
                  point. The ± is rough: the same players repeat week to week.
                </p>
              ) : null;
            })()}
          </div>
        )}
        <p className="text-xs leading-snug text-ink-faint">
          Each week the model and a simple baseline (scoring history, form and ICT) each pick a fresh 15
          (position quotas, max 3 per club, no budget, so both lean on premiums); their best XIs are scored
          on real points. No captain, transfers or hits: it tests the projections, not anyone&rsquo;s team.
        </p>
      </div>
    </Module>
  );
}
