import type { OrderOut } from '@twiggy/schemas';
import { useLayoutEffect, useRef, useState } from 'react';
import { useNow } from '../lib/use-now';
import { rideProgress } from './progress';

const ROAD = 'M96 188C170 188 168 118 246 118S322 206 408 206 486 92 566 92 640 150 704 150';

/** The way from the kitchen to the door. The rider's place on it comes from the server's times. */
export function Route({ order }: { order: OrderOut }) {
  const moving = order.status === 'OUT_FOR_DELIVERY';
  const now = useNow(250, moving);
  const road = useRef<SVGPathElement>(null);
  const [length, setLength] = useState(0);
  useLayoutEffect(() => setLength(road.current?.getTotalLength() ?? 0), []);

  // The scooter waits beside the kitchen and stops short of the door, not inside either.
  const progress = rideProgress(order, now);
  const along = length * (0.07 + 0.87 * progress);
  const at = road.current?.getPointAtLength(along) ?? { x: 130, y: 184 };
  const ahead = road.current?.getPointAtLength(along + 6) ?? at;
  const angle =
    progress === 0 || progress === 1
      ? 0
      : (Math.atan2(ahead.y - at.y, ahead.x - at.x) * 180) / Math.PI;
  const cooking = order.status === 'PREPARING';

  return (
    <svg
      className={`route route-${order.status.toLowerCase()}`}
      viewBox="0 0 800 260"
      aria-hidden="true"
    >
      <path className="route-road" d={ROAD} />
      <path ref={road} className="route-line" d={ROAD} />
      <path
        className="route-done"
        d={ROAD}
        style={{
          strokeDasharray: length,
          strokeDashoffset: progress === 0 ? length : length - along,
        }}
      />

      <g className="route-kitchen" transform="translate(28 96)">
        <path className="fill" d="M4 40H64V92H4z" />
        <path
          className="ink"
          d="M4 40H64V92H4zM-2 40L8 18H60L70 40zM12 18l-4 22M26 18l-2 22M42 18l2 22M56 18l4 22M24 92V60H44V92"
        />
        {cooking && (
          <g className="route-steam">
            <path d="M22 10c-6-7 6-10 0-18" />
            <path d="M34 8c-6-7 6-10 0-18" />
            <path d="M46 10c-6-7 6-10 0-18" />
          </g>
        )}
      </g>

      <g className="route-home" transform="translate(704 62)">
        <path className="fill" d="M6 38L36 12 66 38V88H6z" />
        <path className="ink" d="M6 38V88H66V38M0 43L36 12 72 43M28 88V60H46V88" />
        <path className="route-window" d="M31 34H42V45H31z" />
      </g>

      <g
        className="route-rider"
        style={{ transform: `translate(${at.x}px, ${at.y}px) rotate(${angle * 0.6}deg)` }}
      >
        <g transform="translate(-26 -46)">
          <path className="carrier" d="M1 27V6C1 0 21 0 21 6V27" />
          <path className="box" d="M3 6H19V12H3zM3 13H19V19H3zM3 20H19V26H3z" />
          <path
            className="ink"
            d="M4 34H30L38 34 44 18 40 18M20 28H4C0 28 0 34 4 34M30 34C32 26 26 24 20 28"
          />
          <path className="ink" d="M26 24L28 10M28 13L40 19" />
          <circle className="helmet" cx="28" cy="4" r="5" />
          <circle className="wheel" cx="10" cy="38" r="6" />
          <circle className="wheel" cx="44" cy="38" r="6" />
        </g>
      </g>
    </svg>
  );
}
