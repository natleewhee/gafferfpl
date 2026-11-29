/** A thin line chart for a handful of weeks. Each series is drawn on one shared scale; a null value
 * breaks the line rather than dropping it to zero (a week on its own between two gaps has no line). Decorative: the numbers it shows are always
 * written out beside it, so it is hidden from screen readers. */
export type SparkSeries = { values: (number | null)[]; color: string; dashed?: boolean };

const W = 100;
const PAD = 3;

export default function Sparkline({ series, height = 32, className = "" }: { series: SparkSeries[]; height?: number; className?: string }) {
  const all = series.flatMap((s) => s.values).filter((v): v is number => v != null && Number.isFinite(v));
  const n = Math.max(0, ...series.map((s) => s.values.length));
  if (all.length === 0 || n === 0) return null;
  const lo = Math.min(0, ...all);
  const hi = Math.max(lo + 1, ...all);
  const x = (i: number) => (n === 1 ? W / 2 : PAD + (i / (n - 1)) * (W - PAD * 2));
  const y = (v: number) => PAD + (1 - (v - lo) / (hi - lo)) * (height - PAD * 2);

  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className={`block w-full ${className}`} style={{ height }} aria-hidden>
      {series.map((s, k) => {
        const runs: string[][] = [[]];
        s.values.forEach((v, i) => {
          if (v == null || !Number.isFinite(v)) runs.push([]);
          else runs[runs.length - 1].push(`${x(i).toFixed(2)},${y(v).toFixed(2)}`);
        });
        return (
          <g key={k}>
            {runs.filter((r) => r.length > 1).map((r, j) => (
              <polyline
                key={j}
                points={r.join(" ")}
                fill="none"
                stroke={s.color}
                strokeWidth={1.6}
                strokeDasharray={s.dashed ? "3 2" : undefined}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
}
