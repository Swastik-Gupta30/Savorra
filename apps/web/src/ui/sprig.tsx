// The curry-leaf sprig: Twiggy's mark, and the shape every progress display grows from.

const LEAF = 'M0 0C3.5-6 10-8.5 18-5.5 21-4.3 23-2 24 0 23 2 21 4.3 18 5.5 10 8.5 3.5 6 0 0Z';

/** One leaf, growing out of the point where it meets the stem. */
export function Leaf({ className }: { className?: string }) {
  return (
    <svg viewBox="-1 -9 26 18" className={className} aria-hidden="true">
      <path className="leaf-blade" d={LEAF} />
      <path className="leaf-vein" d="M2 0H20" />
    </svg>
  );
}

const MARK: [x: number, y: number, angle: number][] = [
  [20, 34, 205],
  [20.5, 28, -28],
  [20.5, 21, 212],
  [21, 15, -36],
  [21.5, 9, -84],
];

/** The logo. `filled` leaves are solid and the others are outlines, so it can also count steps. */
export function Sprig({ filled = 5, className = '' }: { filled?: number; className?: string }) {
  return (
    <svg viewBox="0 0 42 44" className={`sprig ${className}`} aria-hidden="true">
      <path className="sprig-stem" d="M19 43C19 31 19.5 20 21.8 7" />
      {MARK.map(([x, y, angle], index) => (
        <path
          key={y}
          className={index < filled ? 'sprig-leaf is-filled' : 'sprig-leaf'}
          d={LEAF}
          transform={`translate(${x} ${y}) rotate(${angle}) scale(.72)`}
        />
      ))}
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <Sprig />
      <span>Twiggy</span>
    </span>
  );
}
