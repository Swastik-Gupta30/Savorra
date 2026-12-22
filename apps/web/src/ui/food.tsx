import type { DishOut } from '@twiggy/schemas';
import { photoOf } from '../lib/photos';
import { Leaf } from './sprig';

/** India's own food labels: a green dot for vegetarian, a brown triangle for meat. */
export function VegMark({ type }: { type: DishOut['veg_type'] }) {
  const name = { veg: 'Vegetarian', egg: 'Contains egg', nonveg: 'Not vegetarian' }[type];
  return (
    <svg className={`vegmark vegmark-${type}`} viewBox="0 0 16 16" role="img" aria-label={name}>
      <rect x="1" y="1" width="14" height="14" />
      {type === 'nonveg' ? <path d="M8 4l4.2 7.5H3.8z" /> : <circle cx="8" cy="8" r="3.6" />}
    </svg>
  );
}

export function Spice({ level }: { level: number }) {
  if (level === 0) return <span className="spice">Not spicy</span>;
  return (
    <span className="spice" role="img" aria-label={`Spice ${level} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <i key={n} className={n <= level ? 'is-on' : ''} />
      ))}
    </span>
  );
}

/** A photo of this kind of dish. The name is always next to it, so it needs no description. */
export function DishPhoto({
  name,
  large = false,
  eager = false,
  className = '',
}: {
  name: string;
  large?: boolean;
  /** For photos the page opens with. */
  eager?: boolean;
  className?: string;
}) {
  const photo = photoOf(name);
  if (!photo)
    return (
      <span className={`photo photo-none ${className}`}>
        <Leaf />
      </span>
    );
  return (
    <img
      className={`photo ${className}`}
      src={large ? photo.large : photo.small}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      width={large ? 960 : 240}
      height={large ? 720 : 240}
    />
  );
}
