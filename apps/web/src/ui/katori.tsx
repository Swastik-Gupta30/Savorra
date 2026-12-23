import type { ReactNode } from 'react';
import { foodOf, type Food } from '../lib/dishes';

// Food in a steel katori, seen from above. Drawn in code, so each dish has its own and none of them
// pretends to be a photo of what the restaurant serves. The gradients are in `steel.tsx`.

/** Evenly scattered places in a circle, always the same ones for the same dish. */
function scatter(count: number, reach: number, seed = 0): { x: number; y: number; turn: number }[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = i * 2.39996 + seed;
    const away = reach * Math.sqrt((i + 0.5) / count);
    const round = (value: number) => Math.round(value * 10) / 10;
    return {
      x: round(50 + away * Math.cos(angle)),
      y: round(50 + away * Math.sin(angle)),
      turn: Math.round((i * 137 + seed * 50) % 360),
    };
  });
}
const at = (x: number, y: number, turn = 0) => `translate(${x} ${y}) rotate(${turn})`;
const pick = (colours: readonly string[], index: number) => colours[index % colours.length];
const CORIANDER = '#5b8a32';

const LEAF = 'M0 0C2-3 6-3 8 0 6 3 2 3 0 0Z';
const garnish = (count: number, reach: number, seed: number, colour = CORIANDER) =>
  scatter(count, reach, seed).map(({ x, y, turn }) => (
    <path key={`${x} ${y}`} d={LEAF} fill={colour} transform={at(x, y, turn)} />
  ));

function draw(food: Food): ReactNode {
  switch (food.kind) {
    case 'gravy':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill={food.base} />
          {scatter(7, 25, 1.1).map(({ x, y, turn }) => (
            <g key={x} transform={at(x, y, turn)}>
              {food.bit === 'cube' ? (
                <rect x="-6" y="-6" width="12" height="12" rx="2.5" fill={food.bits} />
              ) : food.bit === 'curl' ? (
                <path
                  d="M-6 3A6.5 6.5 0 1 1 5 5"
                  fill="none"
                  stroke={food.bits}
                  strokeWidth="5"
                  strokeLinecap="round"
                />
              ) : (
                <ellipse rx="8" ry="6" fill={food.bits} />
              )}
            </g>
          ))}
          {food.swirl && (
            <path
              d="M50 50C54 45 60 49 57 55 52 63 40 60 39 50 38 36 54 31 64 39 75 49 69 68 53 72"
              fill="none"
              stroke={food.swirl}
              strokeWidth="3.4"
              strokeLinecap="round"
            />
          )}
          {garnish(4, 20, 3)}
        </>
      );
    case 'rice':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill={food.base} />
          {scatter(74, 36).map(({ x, y, turn }, i) => (
            <rect
              key={i}
              x="-3.6"
              y="-1"
              width="7.2"
              height="2"
              rx="1"
              fill={i % 3 === 0 ? '#0000001f' : '#ffffff7a'}
              transform={at(x, y, turn)}
            />
          ))}
          {scatter(9, 28, 2).map(({ x, y, turn }, i) => (
            <rect
              key={x}
              x="-4"
              y="-2.6"
              width="8"
              height="5.2"
              rx="2"
              fill={pick(food.bits, i)}
              transform={at(x, y, turn)}
            />
          ))}
          {food.egg &&
            [at(40, 42, 20), at(61, 58, -40)].map((place) => (
              <g key={place} transform={place}>
                <ellipse rx="11" ry="8.5" fill="#fffaf0" />
                <circle r="4.6" fill="#f2b01e" />
              </g>
            ))}
        </>
      );
    case 'balls': {
      const size = food.count > 5 ? 10.5 : 12.5;
      return (
        <>
          <circle cx="50" cy="50" r="38" fill={food.pool} />
          {Array.from({ length: food.count }, (_, i) => {
            const middle = food.count > 4 && i === 0;
            const angle = (i / (food.count > 4 ? food.count - 1 : food.count)) * Math.PI * 2 + 0.5;
            const reach = middle ? 0 : food.count > 4 ? 22.5 : 17;
            const x = Math.round(50 + Math.cos(angle) * reach);
            const y = Math.round(50 + Math.sin(angle) * reach);
            return (
              <g key={i} transform={at(x, y)}>
                <circle cy="1.6" r={size} fill="#0000002b" />
                <circle r={size} fill={food.ball} />
                <circle cx="-3.4" cy="-3.8" r={size / 3} fill="#ffffff4d" />
                {food.ring && <circle r="3.8" fill={food.pool} />}
                {food.top && <path d={LEAF} fill={food.top} transform="translate(-3 1)" />}
              </g>
            );
          })}
        </>
      );
    }
    case 'chunks': {
      const size = food.count < 5 ? 19 : 13;
      return (
        <>
          <circle cx="50" cy="50" r="38" fill={food.bed} />
          {scatter(food.count, food.count < 5 ? 21 : 26, 0.4).map(({ x, y, turn }) => (
            <g key={x} transform={at(x, y, turn)}>
              <rect
                x={-size / 2}
                y={-size / 2 + 1.6}
                width={size}
                height={size}
                rx="3"
                fill="#00000033"
              />
              <rect
                x={-size / 2}
                y={-size / 2}
                width={size}
                height={size}
                rx="3"
                fill={food.piece}
              />
              <path
                d={`M${-size / 2 + 3} -2H${size / 2 - 3}M${-size / 2 + 3} 2.5H${size / 2 - 3}`}
                stroke="#00000026"
                strokeWidth="1.6"
              />
            </g>
          ))}
          {food.extra &&
            scatter(9, 31, 2.2).map(({ x, y, turn }) => (
              <rect
                key={x}
                x="-3.4"
                y="-2.2"
                width="6.8"
                height="4.4"
                rx="1.6"
                fill={food.extra}
                transform={at(x, y, turn)}
              />
            ))}
        </>
      );
    }
    case 'mix':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill={food.base} />
          {scatter(34, 33).map(({ x, y, turn }, i) => (
            <rect
              key={i}
              x="-3.6"
              y="-3"
              width="7.2"
              height="6"
              rx={i % 2 ? 3 : 1.4}
              fill={pick(food.colours, i)}
              transform={at(x, y, turn)}
            />
          ))}
        </>
      );
    case 'noodles':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill={food.base} />
          <g fill="none" stroke={food.strand} strokeWidth="2.4" strokeLinecap="round">
            {scatter(26, 25, 0.8).map(({ x, y, turn }) => (
              <path key={x} d="M-13 2C-7-7 5-7 12 3" transform={at(x, y, turn)} />
            ))}
          </g>
          {scatter(11, 27, 1.7).map(({ x, y, turn }, i) => (
            <rect
              key={x}
              x="-5"
              y="-1.6"
              width="10"
              height="3.2"
              rx="1.4"
              fill={pick(food.bits, i)}
              transform={at(x, y, turn)}
            />
          ))}
        </>
      );
    case 'dosa':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill="#e4e7e8" />
          <circle cx="66" cy="68" r="11" fill={food.chutney} />
          <circle cx="66" cy="68" r="11" fill="none" stroke="#8b9499" strokeWidth="1.6" />
          <g transform="rotate(-32 50 50)">
            <rect x="12" y="35" width="76" height="24" rx="12" fill="#00000026" />
            <rect x="12" y="32" width="76" height="24" rx="12" fill={food.base} />
            <path
              d="M18 40H82M22 48H78"
              stroke="#8a4a1666"
              strokeWidth="2.2"
              strokeDasharray="9 5"
            />
            <path d="M14 44C14 36 20 34 26 34" fill="none" stroke="#fff6" strokeWidth="2.6" />
          </g>
        </>
      );
    case 'flat':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill="#e4e7e8" />
          <circle cx="50" cy="50" r="33" fill={food.base} />
          {scatter(15, 28, 0.6).map(({ x, y, turn }, i) => (
            <ellipse
              key={x}
              rx={3 + (i % 3)}
              ry={2 + (i % 2)}
              fill={food.char}
              opacity="0.6"
              transform={at(x, y, turn)}
            />
          ))}
          <rect x="43" y="42" width="15" height="13" rx="3" fill="#fff3bd" />
        </>
      );
    case 'pair':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill="#e4e7e8" />
          <circle cx="61" cy="60" r="22" fill={food.side} />
          {scatter(9, 17, 1).map(({ x, y }) => (
            <circle key={x} cx={x + 11} cy={y + 10} r="2.6" fill="#0000002e" />
          ))}
          <circle cx="37" cy="39" r="20" fill="#0000002b" />
          <circle cx="36" cy="37" r="20" fill={food.bread} />
          <path d="M24 32C28 23 40 20 48 26" fill="none" stroke="#fff8" strokeWidth="3.4" />
          <g transform="translate(14 14)">{garnish(3, 12, 2)}</g>
        </>
      );
    case 'idli':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill="#e4e7e8" />
          <circle cx="66" cy="65" r="17" fill="#c4611c" />
          {scatter(6, 12, 1).map(({ x, y }) => (
            <circle key={x} cx={x + 16} cy={y + 15} r="2.4" fill="#f0b45c" />
          ))}
          {[
            [35, 34],
            [59, 34],
            [34, 59],
          ].map(([x, y]) => (
            <g key={`${x} ${y}`}>
              <circle cx={x} cy={(y ?? 0) + 2} r="14" fill="#00000024" />
              <circle cx={x} cy={y} r="14" fill="#fffaf0" />
              <circle cx={x} cy={y} r="9" fill="none" stroke="#e9dcc2" strokeWidth="1.6" />
            </g>
          ))}
        </>
      );
    case 'roll':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill="#e4e7e8" />
          {[-13, 13].map((y) => (
            <g key={y} transform={`rotate(-28 50 50) translate(0 ${y})`}>
              <rect x="18" y="40" width="64" height="22" rx="11" fill="#e0ab5b" />
              <path d="M30 41L38 61M44 41L52 61" stroke="#a5662a88" strokeWidth="2.4" />
              <circle cx="72" cy="51" r="9" fill="#93401a" />
              <path d="M66 49H78M68 54H77" stroke={CORIANDER} strokeWidth="2.6" />
            </g>
          ))}
        </>
      );
    case 'thali':
      return (
        <>
          <circle cx="50" cy="50" r="38" fill="#e4e7e8" />
          {['#d65a1c', '#e8b93c', '#5b8a32', '#6b2a10', '#fffaf0'].map((colour, i) => {
            const angle = (i / 5) * Math.PI * 2 - 1.57;
            const [x, y] = [50 + Math.cos(angle) * 25, 50 + Math.sin(angle) * 25];
            return (
              <g key={colour}>
                <circle cx={x} cy={y} r="11.5" fill="#9aa3a8" />
                <circle cx={x} cy={y} r="9.6" fill={colour} />
              </g>
            );
          })}
          <circle cx="50" cy="50" r="12" fill="#fbf3de" />
          {scatter(12, 10).map(({ x, y, turn }) => (
            <rect
              key={x}
              x="-2.6"
              y="-0.8"
              width="5.2"
              height="1.6"
              rx="0.8"
              fill="#00000024"
              transform={at(x, y, turn)}
            />
          ))}
        </>
      );
  }
}

/** The dish's name is always written next to it, so the drawing needs no description. */
export function Katori({ name, className = '' }: { name: string; className?: string }) {
  const food = foodOf(name);
  return (
    <svg className={`katori ${className}`} viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="49" fill="url(#steel-rim)" />
      <circle cx="50" cy="50" r="44.5" fill="url(#steel-bowl)" />
      {food && draw(food)}
      <circle cx="50" cy="50" r="38" fill="url(#bowl-shade)" />
    </svg>
  );
}
