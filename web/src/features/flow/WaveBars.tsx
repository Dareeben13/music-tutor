// A row of loudness bars, as on the processing and picker boards. `fill`
// colours each bar; values are 0 to 1.

/** Lifts quiet bars so the shape reads, the way the boards draw them. */
export function barHeight(v: number, max: number, floor = 0.15): number {
  return Math.max(3, Math.round(max * (floor + (1 - floor) * Math.sqrt(Math.max(0, Math.min(1, v))))));
}

export function WaveBars({ values, max, fill, className = '' }: { values: number[]; max: number; fill: (i: number, n: number) => string; className?: string }) {
  return (
    <div className={`bars ${className}`} aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} style={{ height: barHeight(v, max), background: fill(i, values.length) }} />
      ))}
    </div>
  );
}

/** A finger colour at some opacity. */
export function finger(n: number, alpha = 1): string {
  return alpha >= 1 ? `var(--finger-${n})` : `color-mix(in srgb, var(--finger-${n}) ${Math.round(alpha * 100)}%, transparent)`;
}
