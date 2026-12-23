// Steel, drawn flat: the same tiffin as the 3D one, light enough for every screen.

/** The gradients and the punched dots, once per page. Everything else refers to them by id. */
export function SteelDefs() {
  return (
    <svg width="0" height="0" className="steel-defs" aria-hidden="true">
      <defs>
        <linearGradient id="steel">
          <stop offset="0" stopColor="#4f585d" />
          <stop offset="0.05" stopColor="#c9d0d3" />
          <stop offset="0.13" stopColor="#ffffff" />
          <stop offset="0.24" stopColor="#d9dee1" />
          <stop offset="0.43" stopColor="#aeb7bc" />
          <stop offset="0.6" stopColor="#dde2e4" />
          <stop offset="0.76" stopColor="#f4f6f6" />
          <stop offset="0.86" stopColor="#939da2" />
          <stop offset="0.95" stopColor="#b6bfc3" />
          <stop offset="1" stopColor="#4a5358" />
        </linearGradient>
        <linearGradient id="steel-edge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.75" />
          <stop offset="0.35" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#1b2226" stopOpacity="0.34" />
        </linearGradient>
        <linearGradient id="steel-rim" x1="0.1" y1="0.1" x2="0.9" y2="0.9">
          <stop offset="0" stopColor="#fbfcfc" />
          <stop offset="0.35" stopColor="#aab3b8" />
          <stop offset="0.6" stopColor="#f0f3f4" />
          <stop offset="1" stopColor="#7a8388" />
        </linearGradient>
        <linearGradient id="steel-bowl" x1="0.1" y1="0.1" x2="0.9" y2="0.9">
          <stop offset="0" stopColor="#7f888d" />
          <stop offset="0.5" stopColor="#c6cdd0" />
          <stop offset="1" stopColor="#f6f8f8" />
        </linearGradient>
        <radialGradient id="bowl-shade" cx="0.56" cy="0.58" r="0.56">
          <stop offset="0.72" stopColor="#1b0f05" stopOpacity="0" />
          <stop offset="1" stopColor="#1b0f05" stopOpacity="0.34" />
        </radialGradient>
        <linearGradient id="steel-strap" gradientUnits="userSpaceOnUse" x1="15" x2="245">
          <stop offset="0" stopColor="#e9edee" />
          <stop offset="0.03" stopColor="#8b9499" />
          <stop offset="0.3" stopColor="#f6f8f8" />
          <stop offset="0.6" stopColor="#a5aeb3" />
          <stop offset="0.97" stopColor="#dfe4e6" />
          <stop offset="1" stopColor="#6d767b" />
        </linearGradient>
        <pattern id="punched" width="2" height="2" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.98" fill="#17110e" />
        </pattern>
      </defs>
    </svg>
  );
}

const TIER = 56;
const HEAD = 78;

/** A tiffin with a tier for each name. The names are written next to it too, so it stays silent. */
export function Tiffin({
  tiers,
  lid = 'shut',
  closing = false,
  className = '',
}: {
  tiers: readonly string[];
  lid?: 'open' | 'shut';
  /** Drops the lid and snaps the clip once, when it appears. */
  closing?: boolean;
  className?: string;
}) {
  const shown = tiers.length > 4 ? [...tiers.slice(0, 3), `${tiers.length - 3} more`] : tiers;
  const bottom = HEAD + shown.length * TIER;
  return (
    <svg
      className={`tiffin tiffin-${lid} ${closing ? 'is-closing' : ''} ${className}`}
      viewBox={`0 0 260 ${bottom + 16}`}
      aria-hidden="true"
    >
      <path
        className="tiffin-strap"
        d={`M20 ${bottom + 9}V62C20 26 70 16 130 16S240 26 240 62V${bottom + 9}Z`}
        fill="none"
        stroke="url(#steel-strap)"
        strokeWidth="7"
        strokeLinejoin="round"
      />
      {shown.map((name, index) => (
        <g key={index} transform={`translate(0 ${HEAD + index * TIER})`}>
          <rect x="31" y="3" width="198" height={TIER - 1} rx="8" fill="url(#steel)" />
          <rect x="31" y="3" width="198" height={TIER - 1} rx="8" fill="url(#steel-edge)" />
          <rect x="26" y="0" width="208" height="9" rx="4.5" fill="url(#steel)" />
          <rect x="26" y="0" width="208" height="9" rx="4.5" fill="url(#steel-edge)" />
          <Engraved text={name} />
        </g>
      ))}
      <g className="tiffin-lid">
        <path d="M27 76C27 62 62 52 130 52S233 62 233 76Z" fill="url(#steel)" />
        <path d="M27 76C27 62 62 52 130 52S233 62 233 76Z" fill="url(#steel-edge)" />
        <rect x="22" y="71" width="216" height="8" rx="4" fill="url(#steel)" />
      </g>
      <g className="tiffin-clip">
        <rect x="112" y="40" width="36" height="13" rx="4" fill="url(#steel)" />
        <rect x="88" y="8" width="84" height="16" rx="8" fill="#17110e" />
      </g>
    </svg>
  );
}

/** Dots, like the name hammered into a family's tiffin. */
function Engraved({ text: name }: { text: string }) {
  const text = name.replace(/ \(.*\)$/, ''); // "(Regular)" is for the bill
  const size = Math.max(11, Math.min(28, 340 / Math.max(text.length, 1)));
  const place = { x: 130, y: TIER / 2 + 5 + size * 0.34, fontSize: size };
  return (
    <g className="engraved">
      <text {...place} y={place.y + 1} fill="#fff" opacity="0.75">
        {text}
      </text>
      <text {...place} fill="url(#punched)">
        {text}
      </text>
    </g>
  );
}
