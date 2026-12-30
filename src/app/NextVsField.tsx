"use client";

import type { Forecast } from "@/lib/snapshots";
import { fieldEdge, signed, type EdgeRow, type FieldNext } from "@/lib/fieldEdge";

/* "GW17 vs the Top 1k": the model's XI against the field before the deadline, where it gains and
 * loses, and what each transfer option does to it. Nat (22 Dec): the app "looks too beautiful but
 * doesn't value add in terms of stats or decisions"; rank is won against the field, and the Live
 * tab only showed it once the matches had started, too late to act on. */

/** The model's XI for this gameweek against the field, for the digest's one-line summary too. */
export function modelEdge(forecast: Forecast, next: FieldNext) {
  const poolById = new Map((forecast.pool ?? []).map((p) => [p.id, p]));
  const squadById = new Map(forecast.squad.players.map((p) => [p.id, p]));
  const xpOf = (id: number) => poolById.get(id)?.perGameweek?.[0] ?? squadById.get(id)?.projectedPoints ?? null;
  const nameOf = (id: number) => poolById.get(id)?.webName ?? squadById.get(id)?.webName ?? `#${id}`;
  const base = fieldEdge(next, forecast.squad.startingXi, forecast.captain?.id ?? null, xpOf, nameOf);
  // each one-week transfer option's XI and captain, as the optimiser picked them
  const options = (forecast.scenarios?.byHorizon["1"] ?? []).map((s) => {
    const xi = s.xiByGw?.[0];
    // an incoming player's xP comes with the pool, sent after the first paint: until then, no figure
    const known = xi?.every((id) => xpOf(id) != null);
    const e = xi && known ? fieldEdge(next, xi, s.captainByGw?.[0] ?? null, xpOf, nameOf, s.hitCost ?? 0) : null;
    return { scenario: s, edge: e };
  });
  return { base, options };
}

function Rows({ rows, tone }: { rows: EdgeRow[]; tone: "up" | "down" }) {
  if (!rows.length) return <p className="text-xs text-ink-faint">None worth naming.</p>;
  return (
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.id} className="flex items-baseline gap-2 text-xs" data-testid={`field-row-${tone === "up" ? "edge" : "threat"}`}>
          <span className="sr-only">{`${r.webName}${r.mult === 2 ? ", your captain" : ""}: Top 1k ownership ${Math.round(r.eo)}%, ${r.xp.toFixed(1)} expected points, ${signed(r.share)} for you against them`}</span>
          <span className="min-w-0 flex-1 truncate text-ink" aria-hidden>
            {r.webName}
            {r.mult === 2 && <span className="ml-1 text-ink-faint">(C)</span>}
          </span>
          <span aria-hidden className="shrink-0 font-mono tabular-nums text-ink-faint" title="the Top 1k's effective ownership, captaincy included">
            {Math.round(r.eo)}%
          </span>
          <span aria-hidden className="w-9 shrink-0 text-right font-mono tabular-nums text-ink-faint" title="expected points this gameweek">
            {r.xp.toFixed(1)}
          </span>
          <span
            aria-hidden
            className="w-10 shrink-0 text-right font-mono font-semibold tabular-nums"
            style={{ color: tone === "up" ? "var(--up)" : "var(--down)" }}
          >
            {signed(r.share)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function NextVsField({
  forecast,
  next,
  overall,
}: {
  forecast: Forecast;
  next: FieldNext | null | undefined;
  /** the overall sample: the chance to beat the week's average score (not a rank move, which turns on
   * the managers ranked near you) */
  overall?: FieldNext | null;
}) {
  if (!next || next.gw !== forecast.targetGameweek || !forecast.squad.startingXi?.length) return null;
  const { base, options } = modelEdge(forecast, next);
  const avg = overall && overall.gw === forecast.targetGameweek ? modelEdge(forecast, overall).base : null;
  const roll = options.find((o) => o.scenario.transfersIn.length === 0)?.edge ?? null;
  const moves = options.filter((o) => o.scenario.transfersIn.length > 0 && o.edge);
  // Expected points can't separate the options against the field (its side is the same for all):
  // the chance of beating it can, since covering a threat narrows the swing and a differential widens it.
  const bestRank = [...options].filter((o) => o.edge).sort((a, b) => b.edge!.pBeat - a.edge!.pBeat)[0];
  const bestPoints = options[0];
  const pct = (p: number) => `${Math.round(p * 100)}%`;
  const label = (o: (typeof options)[number]) =>
    o.scenario.transfersIn.length === 0 ? "Roll the transfer" : o.scenario.transfersIn.map((p) => p.webName).join(", ");

  return (
    <section className="panel rise p-3 sm:p-4" aria-labelledby="next-vs-field-title" data-testid="next-vs-field">
      <h2 id="next-vs-field-title" className="font-mono text-[13px] font-bold tracking-[0.12em] text-ink">
        GW{forecast.targetGameweek} VS THE TOP 1K
      </h2>
      <p className="mt-0.5 text-xs text-ink-faint">
        Expected, against GW{next.eoGw}&rsquo;s Top 1k picks ({next.n.toLocaleString("en-GB")} managers): their
        ownership moves a little each week.
      </p>

      <div className="mt-3 flex items-end gap-3">
        <span
          className="font-mono text-3xl font-bold leading-none tabular-nums"
          style={{ color: base.edge >= 0 ? "var(--up)" : "var(--down)" }}
          data-testid="field-edge"
        >
          {signed(base.edge)}
        </span>
        <span className="pb-0.5 text-xs text-ink-soft">
          xP {base.edge >= 0 ? "ahead of" : "behind"} the Top 1k with the model&rsquo;s XI
          <span className="block text-ink-faint">
            yours <span className="font-mono">{base.mine.toFixed(1)}</span> · theirs on average{" "}
            <span className="font-mono">{base.field.toFixed(1)}</span> ·{" "}
            <span className="font-mono text-ink-soft" data-testid="field-pbeat">{pct(base.pBeat)}</span> chance to beat them
          </span>
        </span>
      </div>

      {avg && (
        <p className="mt-2 text-xs text-ink-soft" data-testid="field-average">
          Against the average manager ({overall!.n.toLocaleString("en-GB")}-manager sample, GW{overall!.eoGw} picks):{" "}
          <span className="font-mono font-semibold" style={{ color: avg.edge >= 0 ? "var(--up)" : "var(--down)" }}>
            {signed(avg.edge)}
          </span>{" "}
          xP · <span className="font-mono font-semibold text-ink">{Math.round(avg.pBeat * 100)}%</span> to beat the
          week&rsquo;s average score
        </p>
      )}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <h3 className="eyebrow mb-1">Threats · they own, you don&rsquo;t</h3>
          <Rows rows={base.threats.slice(0, 3)} tone="down" />
        </div>
        <div>
          <h3 className="eyebrow mb-1">Your edges · you own, they mostly don&rsquo;t</h3>
          <Rows rows={base.edges.slice(0, 3)} tone="up" />
        </div>
      </div>
      <p className="mt-1 text-xs text-ink-faint">
        Columns: Top 1k ownership, captaincy counted twice (so a favourite can top 100%) · xP · what he&rsquo;s worth to
        you against them.
      </p>

      {roll && moves.length > 0 && (
        <div className="mt-3 border-t border-[var(--line)] pt-2" data-testid="field-transfers">
          <h3 className="eyebrow mb-1">This week&rsquo;s transfer options, against the field</h3>
          <ul className="space-y-1 text-xs">
            {options
              .filter((o) => o.edge)
              .map((o) => (
                <li key={label(o)} className="flex items-baseline gap-2" data-testid="field-option">
                  <span className="min-w-0 flex-1 truncate text-ink">{label(o)}</span>
                  <span className="shrink-0 font-mono tabular-nums text-ink-faint">
                    {o.edge === roll ? "" : `${signed(o.edge!.edge - roll.edge)} xP`}
                  </span>
                  <span className="w-[4.5rem] shrink-0 text-right font-mono tabular-nums text-ink" data-testid="field-option-pbeat">
                    {pct(o.edge!.pBeat)}
                  </span>
                </li>
              ))}
          </ul>
          <p className="mt-1 text-xs text-ink-faint">
            xP gained over rolling, and the chance of beating the Top 1k&rsquo;s average this week. The chance assumes
            each player&rsquo;s points vary about three times as much as a plain count with his xP as its average (the model&rsquo;s own misses so far), so read it as a comparison, not a forecast.
          </p>
          {bestRank && bestPoints && bestRank !== bestPoints && (
            <p className="mt-1.5 text-xs text-[var(--warn)]" data-testid="field-split">
              Chasing rank, {label(bestRank)} gives the best chance against the field ({pct(bestRank.edge!.pBeat)}), ahead of
              the points pick, {label(bestPoints)}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
