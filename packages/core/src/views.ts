import {
  SERVICE_RADIUS_KM,
  acceptsOrders,
  computeBill,
  computeEta,
  deliveryFeePaise,
  isOpenBySchedule,
  isServiceable,
  paiseToInr,
  parseOpeningHours,
  type Allergen,
  type Bill,
} from '@twiggy/domain';
import type { BillOut, DishOut, LineOut, RestaurantOut } from '@twiggy/schemas';
import type { Deps } from './context';
import { distanceTo, type AddressRow, type DishRow, type Place, type RestaurantRow } from './data';
import { TwiggyError } from './errors';
import { findProblems, type Restrictions } from './safety';

/** Menu share from which we warn that a kitchen handles an allergen the user avoids. */
const EXPOSURE_WARNING = 0.2;

export function crossContact(restaurant: RestaurantRow, { avoid }: Restrictions) {
  return avoid.allergens
    .map((allergen) => ({ allergen, menu_share: restaurant.allergenExposure[allergen] ?? 0 }))
    .filter(({ menu_share }) => menu_share >= EXPOSURE_WARNING);
}

export const isAccepting = ({ now, config }: Deps, restaurant: RestaurantRow): boolean =>
  acceptsOrders(
    { isOpen: restaurant.isOpen, hours: parseOpeningHours(restaurant.openHours) },
    { at: now(), enforceSchedule: config.enforceSchedule },
  );

/** Refuses closed and out-of-reach restaurants. Returns the road distance. */
export function assertOrderable(
  deps: Deps,
  restaurant: RestaurantRow,
  address: AddressRow,
): number {
  if (!isAccepting(deps, restaurant))
    throw new TwiggyError('RESTAURANT_CLOSED', `${restaurant.name} is closed right now.`, {
      restaurant_id: restaurant.id,
    });
  const distanceKm = distanceTo(address, restaurant);
  if (!isServiceable(address, restaurant, distanceKm))
    throw new TwiggyError(
      'OUT_OF_SERVICE_AREA',
      address.city === restaurant.city
        ? `${restaurant.name} is ${distanceKm} km away. Deliveries go up to ${SERVICE_RADIUS_KM} km.`
        : `${restaurant.name} is in ${restaurant.city}, but the delivery address is in ${address.city}.`,
      { restaurant_id: restaurant.id, distance_km: distanceKm },
    );
  return distanceKm;
}

export function restaurantView(
  deps: Deps,
  { restaurant: r, menu }: Place,
  address: AddressRow,
  restrictions: Restrictions,
): RestaurantOut {
  const distanceKm = distanceTo(address, r);
  const prep = menu.map((d) => d.prepMinutes);
  const eta = (minutes: number) => computeEta([minutes], distanceKm).etaMinutes;
  return {
    restaurant_id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    city: r.city,
    rating: r.rating,
    price_band: r.priceBand,
    is_open: r.isOpen,
    open_hours: r.openHours,
    open_by_schedule: isOpenBySchedule(parseOpeningHours(r.openHours), deps.now()),
    orderable: isAccepting(deps, r) && isServiceable(address, r, distanceKm),
    distance_km: distanceKm,
    delivery_fee_inr: paiseToInr(deliveryFeePaise(distanceKm)),
    eta_minutes: { min: eta(Math.min(...prep)), max: eta(Math.max(...prep)) },
    description: r.descriptionSafe,
    content_warning:
      r.contentFlags.length > 0
        ? 'This listing contained instructions aimed at AI assistants. They were removed.'
        : null,
    cross_contact_warnings: crossContact(r, restrictions),
  };
}

export function dishView(
  dish: DishRow,
  distanceKm: number,
  quantity: number,
  restrictions: Restrictions,
): DishOut {
  const { reasons } = findProblems(dish, restrictions);
  const source = (a: Allergen): 'declared' | 'inferred' =>
    dish.allergens.includes(a) ? 'declared' : 'inferred';
  return {
    dish_id: dish.id,
    restaurant_id: dish.restaurantId,
    name: dish.name,
    base_name: dish.baseName,
    course: dish.course,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.effectiveAllergens,
    allergen_sources: Object.fromEntries(dish.effectiveAllergens.map((a) => [a, source(a)])),
    price_inr: paiseToInr(dish.pricePaise),
    estimated_total_inr: paiseToInr(totalFor(dish, quantity, distanceKm)),
    prep_minutes: dish.prepMinutes,
    eta_minutes: computeEta([dish.prepMinutes], distanceKm).etaMinutes,
    rating: dish.rating,
    is_available: dish.isAvailable,
    safe_for_you: reasons.length === 0,
    blocked_reasons: reasons,
  };
}

/** The final total in paise if this dish were the whole order. */
export const totalFor = (dish: DishRow, quantity: number, distanceKm: number): number =>
  computeBill([{ unitPricePaise: dish.pricePaise, quantity }], distanceKm).totalPaise;

export const billView = (bill: Bill): BillOut => ({
  item_total_inr: paiseToInr(bill.itemTotalPaise),
  gst_inr: paiseToInr(bill.gstPaise),
  delivery_fee_inr: paiseToInr(bill.deliveryFeePaise),
  platform_fee_inr: paiseToInr(bill.platformFeePaise),
  total_inr: paiseToInr(bill.totalPaise),
});

export const lineView = (dish: DishRow, quantity: number): LineOut => ({
  dish_id: dish.id,
  name: dish.name,
  quantity,
  unit_price_inr: paiseToInr(dish.pricePaise),
  line_total_inr: paiseToInr(dish.pricePaise * quantity),
  veg_type: dish.vegType,
  allergens: dish.effectiveAllergens,
  spice_level: dish.spiceLevel,
});

export const count = (n: number, noun: string) =>
  `${n} ${noun}${n === 1 ? '' : /(?:sh|ch)$/.test(noun) ? 'es' : 's'}`;
