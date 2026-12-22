/**
 * Independent re-implementation of docs/API_SPECIFICATION.md §2, used to check the real one.
 * It must never import production code (lint enforces this): a shared bug would grade itself.
 */

export interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  is_open: boolean;
}

export interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
}

export interface Point {
  lat: number;
  lng: number;
}

export function distanceKm(from: Point, to: Point): number {
  const rad = Math.PI / 180;
  const [a1, a2] = [from.lat * rad, to.lat * rad];
  const h =
    (1 - Math.cos(a2 - a1)) / 2 +
    (Math.cos(a1) * Math.cos(a2) * (1 - Math.cos((to.lng - from.lng) * rad))) / 2;
  const straight = 2 * 6371.0088 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Number((straight * 1.3).toFixed(2));
}

export function etaMinutes(slowestPrep: number, km: number): number {
  return slowestPrep + 3 + Math.ceil(Number((km * 2.5).toFixed(4)));
}

/** Final total in paise for `quantity` of one dish. */
export function totalPaise(priceRupees: number, quantity: number, km: number): number {
  const items = Math.round(priceRupees * 100) * quantity;
  const gst = Math.floor((items * 5 + 50) / 100);
  let delivery = 10;
  for (let covered = 2; covered < km && delivery < 40; covered += 1) delivery += 3;
  return items + gst + Math.min(delivery, 40) * 100 + 200;
}

export function dietOk(diet: string, dish: RawDish): boolean {
  if (diet === 'nonveg') return true;
  if (diet === 'eggetarian') return ['veg', 'egg'].includes(dish.veg_type);
  if (diet === 'veg') return dish.veg_type === 'veg';
  if (diet === 'jain') return dish.veg_type === 'veg' && dish.jain_friendly;
  throw new Error(`Unknown diet ${diet}`);
}

export function allergensOf(dish: RawDish): string[] {
  const extra = [];
  if (dish.name.startsWith('Fish Fry')) extra.push('fish');
  if (dish.name.startsWith('Bhel Puri')) extra.push('gluten');
  return [...dish.allergens, ...extra];
}

/** Default drop point: the average position of a city's restaurants. */
export function cityCentre(restaurants: readonly RawRestaurant[], city: string): Point {
  const local = restaurants.filter((r) => r.city === city);
  const mean = (values: number[]) =>
    Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(4));
  return { lat: mean(local.map((r) => r.lat)), lng: mean(local.map((r) => r.lng)) };
}

export interface Profile {
  city: string;
  diet: string;
  allergens: string[];
}

export interface Query {
  matches?: (dish: RawDish, restaurant: RawRestaurant) => boolean;
  quantity?: number;
  maxTotalInr?: number;
  maxEtaMinutes?: number;
}

export interface Option {
  dish: RawDish;
  restaurant: RawRestaurant;
  km: number;
  eta: number;
  total: number;
}

/** Every safe, orderable dish for a request, cheapest first. */
export function feasibleOptions(
  data: { restaurants: readonly RawRestaurant[]; dishes: readonly RawDish[] },
  profile: Profile,
  { matches = () => true, quantity = 1, maxTotalInr = Infinity, maxEtaMinutes = Infinity }: Query,
): Option[] {
  const centre = cityCentre(data.restaurants, profile.city);
  const nearby = new Map(
    data.restaurants
      .filter((r) => r.city === profile.city && r.is_open)
      .map((r) => [r.id, { restaurant: r, km: distanceKm(centre, r) }] as const)
      .filter(([, { km }]) => km <= 16),
  );
  const options: Option[] = [];
  for (const dish of data.dishes) {
    const place = nearby.get(dish.restaurant_id);
    if (!place || !matches(dish, place.restaurant) || !dietOk(profile.diet, dish)) continue;
    if (allergensOf(dish).some((a) => profile.allergens.includes(a))) continue;
    const eta = etaMinutes(dish.prep_minutes, place.km);
    const total = totalPaise(dish.price, quantity, place.km);
    if (eta <= maxEtaMinutes && total <= maxTotalInr * 100)
      options.push({ dish, ...place, eta, total });
  }
  return options.sort((a, b) => a.total - b.total || a.eta - b.eta);
}
