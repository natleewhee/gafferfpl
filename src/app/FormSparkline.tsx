/* A small line of the manager's recent gameweek points, beside a scoreboard figure (Data desk step
 * 2). The newest week is the dot. Read aloud as the list of weeks and points. */
export default function FormSparkline({
  series,
  caption,
  width = 76,
  height = 24,
}: {
  series: { gameweek: number; points: number }[];
  caption: string;
  width?: number;
  height?: number;
}) {
  if (series.length < 2) return null;
  const vals = series.map((s) => s.points);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = 3;
  const x = (i: number) => pad + (i * (width - 2 * pad)) / (series.length - 1);
  const y = (v: number) => (hi === lo ? height / 2 : pad + ((hi - v) * (height - 2 * pad)) / (hi - lo));
  const pts = series.map((s, i) => `${x(i).toFixed(1)},${y(s.points).toFixed(1)}`).join(" ");
  const last = series[series.length - 1];
  const spoken = `${caption}: ${series.map((s) => `GW${s.gameweek} ${s.points}`).join(", ")}`;
  return (
    <span className="ml-auto flex shrink-0 flex-col items-end gap-0.5" data-testid="form-sparkline">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={spoken}>
        <polyline points={pts} fill="none" stroke="var(--text-soft)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(series.length - 1)} cy={y(last.points)} r="2.5" fill="var(--accent)" />
      </svg>
      <span className="eyebrow" aria-hidden="true">
        {caption}
      </span>
    </span>
  );
}
