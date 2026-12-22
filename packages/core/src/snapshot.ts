import type { Allergen, Bill, Diet, EtaBreakdown, VegType } from '@twiggy/domain';
import type { AddressRow, Profile } from './data';
import { sha256 } from './secrets';

/** Limits the user stated for this order. Kept so `place_order` can check them again. */
export interface RequestConstraints {
  maxTotalPaise: number | null;
  maxEtaMinutes: number | null;
  diet: string | null;
  excludeAllergens: string[];
}

/** Exactly what the user is shown and says yes to. */
export interface Snapshot {
  userId: string;
  cartId: string;
  cartVersion: number;
  restaurant: { id: string; accepting: boolean };
  address: { id: string; city: string; lat: number; lng: number };
  lines: {
    dishId: string;
    quantity: number;
    unitPricePaise: number;
    vegType: VegType;
    allergens: Allergen[];
    available: boolean;
  }[];
  bill: Bill;
  eta: EtaBreakdown;
  profile: string;
  constraints: RequestConstraints;
}

/** JSON with sorted keys, so equal content always gives the same hash. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

export const hashSnapshot = (snapshot: Snapshot): Buffer => sha256(canonicalJson(snapshot));

export const profileFingerprint = (p: Profile): string =>
  sha256(
    canonicalJson({
      diet: p.diet satisfies Diet,
      allergens: [...p.allergens].sort(),
      customTerms: [...p.customAllergenTerms].sort(),
      defaultBudgetPaise: p.defaultBudgetPaise,
    }),
  ).toString('hex');

export const addressPart = ({ id, city, lat, lng }: AddressRow): Snapshot['address'] => ({
  id,
  city,
  lat,
  lng,
});

export type StaleReason =
  | 'superseded'
  | 'cart_changed'
  | 'profile_changed'
  | 'address_changed'
  | 'restaurant_closed'
  | 'item_unavailable'
  | 'price_changed';

const MESSAGES: Record<StaleReason, string> = {
  superseded: 'A newer preview replaced this one.',
  cart_changed: 'The cart changed after this preview.',
  profile_changed: 'The diet, allergens or budget in the profile changed after this preview.',
  address_changed: 'The delivery address changed after this preview.',
  restaurant_closed: 'The restaurant closed after this preview.',
  item_unavailable: 'A dish went out of stock after this preview.',
  price_changed: 'The price changed after this preview.',
};
export const staleMessage = (reason: StaleReason) => MESSAGES[reason];

/** Why what the user agreed to no longer holds. */
export function whatChanged(before: Snapshot, after: Snapshot): StaleReason {
  if (before.profile !== after.profile) return 'profile_changed';
  if (canonicalJson(before.address) !== canonicalJson(after.address)) return 'address_changed';
  if (before.restaurant.accepting !== after.restaurant.accepting) return 'restaurant_closed';
  if (after.lines.some((line) => !line.available)) return 'item_unavailable';
  if (before.bill.totalPaise !== after.bill.totalPaise) return 'price_changed';
  return 'cart_changed';
}
