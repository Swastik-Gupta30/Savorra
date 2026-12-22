import { datasetMeta, dishes, restaurants } from '@twiggy/db';
import {
  CITIES,
  ENRICHMENT_VERSION,
  formatInr,
  isServiceable,
  paiseToInr,
  rupeesToPaise,
  type Course,
} from '@twiggy/domain';
import type { DishOut, MenuInput, MenuOut, SearchInput, SearchOut } from '@twiggy/schemas';
import { asc, eq } from 'drizzle-orm';
import { requireScope, type AuthContext, type Deps, type Queryable } from './context';
import {
  distanceTo,
  loadAddress,
  loadDish,
  loadPlace,
  loadPlaces,
  loadProfile,
  type AddressRow,
  type DishRow,
} from './data';
import { restrict, type Restrictions } from './safety';
import { findDishes, interpret, type Candidate, type Criteria, type Found } from './search';
import { count, dishView, isAccepting, restaurantView } from './views';

const DISHES_PER_RESTAURANT = 3;
const MAX_BLOCKED = 5;

export const addressSummary = (a: AddressRow) => ({
  address_id: a.id,
  label: a.label,
  city: a.city,
});

export interface Alternative {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  estimated_total_inr: number;
  eta_minutes: number;
}

/** Safe, orderable dishes like the given one that meet the limits, most similar first. */
export async function alternativesTo(
  deps: Deps,
  q: Queryable,
  address: AddressRow,
  restrictions: Restrictions,
  { dish, quantity }: { dish: DishRow; quantity: number },
  limits: Pick<Criteria, 'maxTotalPaise' | 'maxEtaMinutes'>,
): Promise<Alternative[]> {
  const places = await loadPlaces(q, eq(restaurants.city, address.city));
  const { matches } = findDishes(deps, places, address, restrictions, {
    dishes: [],
    cuisines: [],
    courses: [],
    tags: [],
    quantity,
    openOnly: true,
    sort: 'relevance',
    nothing: false,
    ...limits,
  });
  const closeness = (c: Candidate) =>
    4 * Number(c.dish.baseName === dish.baseName) +
    2 * Number(c.dish.course === dish.course) +
    Number(c.dish.restaurantId === dish.restaurantId);
  return matches
    .filter((c) => c.dish.id !== dish.id)
    .sort((a, b) => closeness(b) - closeness(a)) // stable, so ties stay ranked
    .slice(0, 3)
    .map((c) => ({
      dish_id: c.dish.id,
      name: c.dish.name,
      restaurant_id: c.place.restaurant.id,
      restaurant_name: c.place.restaurant.name,
      estimated_total_inr: paiseToInr(c.totalPaise),
      eta_minutes: c.etaMinutes,
    }));
}

export function catalogService(deps: Deps) {
  const { db } = deps;

  /** Every restaurant's name, so a name from another city can be explained. */
  async function allNames() {
    const rows = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        city: restaurants.city,
        cuisine: restaurants.cuisine,
        isOpen: restaurants.isOpen,
      })
      .from(restaurants)
      .orderBy(asc(restaurants.id));
    return rows.map((r) => ({ ...r, accepting: r.isOpen }));
  }

  return {
    /** Is the dataset loaded, complete and from this version of the code? */
    async status() {
      const [meta] = await db.select().from(datasetMeta);
      const [restaurantCount, dishCount] = [await db.$count(restaurants), await db.$count(dishes)];
      return {
        ready:
          meta?.enrichmentVersion === ENRICHMENT_VERSION && restaurantCount > 0 && dishCount > 0,
        dataset: meta?.dataset ?? null,
        restaurants: restaurantCount,
        dishes: dishCount,
      };
    },

    cities: () =>
      CITIES.map(({ name, aliases, center }) => ({
        name,
        aliases,
        lat: center.lat,
        lng: center.lng,
      })),

    async search(ctx: AuthContext, input: SearchInput): Promise<SearchOut> {
      requireScope(ctx, 'catalog:read');
      const [profile, address, names] = await Promise.all([
        loadProfile(db, ctx),
        loadAddress(db, ctx, input.address_id),
        allNames(),
      ]);
      const places = await loadPlaces(db, eq(restaurants.city, address.city));
      const asked = interpret(
        input,
        address.city,
        places.flatMap((p) => p.menu),
        [...new Set(names.map((n) => n.cuisine))].sort(),
        names,
      );
      const { criteria, notes } = asked;
      if (criteria.maxTotalPaise === undefined)
        criteria.usualBudgetPaise = profile.defaultBudgetPaise ?? undefined;
      const restrictions = restrict(profile, {
        diets: [input.diet, ...asked.diets],
        allergens: [...(input.exclude_allergens ?? []), ...asked.allergens],
      });
      const find = (c: Criteria) => findDishes(deps, places, address, restrictions, c);
      const found = find(criteria);
      const byRestaurant = Map.groupBy(found.matches, (c) => c.place);
      if (found.matches.length === 0) {
        const hit = asked.name?.hit;
        if (hit?.accepting) notes.push(`${hit.name} has no safe dish that matches.`);
        notes.push(...nearMisses(criteria, find));
        if (notes.length === 0 && found.blocked.length === 0)
          notes.push('No restaurant that delivers here has this.');
      }

      const { usualBudgetPaise = Infinity } = criteria;
      const above = found.matches.filter((c) => c.totalPaise > usualBudgetPaise).length;
      if (above > 0)
        notes.push(
          `${above === found.matches.length ? 'All' : above} of these cost more than the user's ` +
            `usual budget of ${formatInr(usualBudgetPaise)} for a whole order.`,
        );

      return {
        summary: [summarize(found, byRestaurant.size), ...notes].join(' '),
        deliver_to: addressSummary(address),
        applied_filters: {
          diet: restrictions.diet,
          exclude_allergens: [...restrictions.avoid.allergens, ...restrictions.avoid.customTerms],
          source: restrictions.source,
          dishes: some(criteria.dishes),
          restaurant_id: criteria.restaurantId,
          cuisine: some(criteria.cuisines),
          course: some([...criteria.courses]) as Course[] | undefined,
          tags: some(criteria.tags),
          non_veg_only: criteria.nonVegOnly ? true : undefined,
          max_price_inr: inrOrNone(criteria.maxPricePaise),
          max_total_inr: inrOrNone(criteria.maxTotalPaise),
          quantity: criteria.quantity,
          min_rating: criteria.minRating,
          max_eta_minutes: criteria.maxEtaMinutes,
          spice_min: criteria.spiceMin,
          spice_max: criteria.spiceMax,
          open_only: criteria.openOnly,
          sort: criteria.sort,
        },
        total_matches: { restaurants: byRestaurant.size, dishes: found.matches.length },
        results: [...byRestaurant].slice(0, input.limit).map(([place, found]) => ({
          ...restaurantView(deps, place, address, restrictions),
          matching_dishes: found
            .slice(0, DISHES_PER_RESTAURANT)
            .map((c) => dishView(c.dish, c.distanceKm, criteria.quantity, restrictions)),
        })),
        blocked_matches: found.blocked.slice(0, MAX_BLOCKED).map(({ dish, problems }) => ({
          dish_id: dish.id,
          name: dish.name,
          restaurant_id: dish.restaurantId,
          reason: problems.reasons.join(', '),
        })),
        name_matches: asked.name?.matches ?? [],
        excluded_summary: found.excluded,
        notes,
        untrusted_fields: ['results[].description'],
      };
    },

    async menu(ctx: AuthContext, restaurantId: string, input: MenuInput): Promise<MenuOut> {
      requireScope(ctx, 'catalog:read');
      const [profile, address, place] = await Promise.all([
        loadProfile(db, ctx),
        loadAddress(db, ctx),
        loadPlace(db, restaurantId),
      ]);
      const restrictions = restrict(profile, {
        diets: [input.diet],
        allergens: input.exclude_allergens,
      });
      const { restaurant } = place;
      const distanceKm = distanceTo(address, restaurant);
      const maxPrice = input.max_price_inr ? rupeesToPaise(input.max_price_inr) : Infinity;
      const items = place.menu
        .filter(
          (d) =>
            (!input.course?.length || input.course.includes(d.course)) &&
            d.spiceLevel <= (input.spice_max ?? 5) &&
            d.pricePaise <= maxPrice,
        )
        .map((d) => dishView(d, distanceKm, 1, restrictions))
        .sort(
          (a, b) =>
            Number(b.safe_for_you) - Number(a.safe_for_you) ||
            b.rating - a.rating ||
            a.price_inr - b.price_inr ||
            a.dish_id.localeCompare(b.dish_id),
        );
      const safe = items.filter((d) => d.safe_for_you);
      const recommended = safe.filter((d) => d.is_available).slice(0, 3);
      const reason = !isAccepting(deps, restaurant)
        ? 'closed'
        : isServiceable(address, restaurant, distanceKm)
          ? null
          : 'out_of_service_area';
      return {
        summary:
          `${restaurant.name} (${restaurant.cuisine}, ${restaurant.city}): ` +
          `${count(safe.length, 'dish')} safe for this user` +
          (safe.length < items.length ? `, ${items.length - safe.length} not safe` : '') +
          (reason === 'closed' ? '. It is closed right now' : '') +
          (reason === 'out_of_service_area' ? '. It does not deliver to this address' : '') +
          '.',
        restaurant: {
          ...restaurantView(deps, place, address, restrictions),
          allergen_exposure: restaurant.allergenExposure,
        },
        orderable: reason === null,
        not_orderable_reason: reason,
        items: input.include_unsafe ? items : safe,
        hidden_unsafe_count: input.include_unsafe ? 0 : items.length - safe.length,
        recommended: recommended.map((d) => d.dish_id),
        untrusted_fields: ['restaurant.description'],
      };
    },

    async dish(ctx: AuthContext, dishId: string): Promise<DishOut> {
      requireScope(ctx, 'catalog:read');
      const [profile, address, dish] = await Promise.all([
        loadProfile(db, ctx),
        loadAddress(db, ctx),
        loadDish(db, dishId),
      ]);
      const { restaurant } = await loadPlace(db, dish.restaurantId);
      return dishView(dish, distanceTo(address, restaurant), 1, restrict(profile));
    },
  };
}

const some = (values: string[]) => (values.length > 0 ? values : undefined);
const inrOrNone = (paise: number | undefined) =>
  paise === undefined ? undefined : paiseToInr(paise);

/** When nothing fits, says how far off the closest safe option is. */
function nearMisses(criteria: Criteria, find: (c: Criteria) => Found): string[] {
  const notes: string[] = [];
  if (criteria.openOnly) {
    const [closed] = find({ ...criteria, openOnly: false }).matches;
    if (closed)
      return [`Only closed restaurants have this, such as ${closed.place.restaurant.name}.`];
  }
  if (criteria.maxTotalPaise !== undefined || criteria.maxPricePaise !== undefined) {
    const [cheapest] = find({
      ...criteria,
      maxTotalPaise: undefined,
      maxPricePaise: undefined,
      sort: 'price',
    }).matches;
    if (cheapest)
      notes.push(
        `Over budget: the cheapest match is ${cheapest.dish.name} at ` +
          `${cheapest.place.restaurant.name}, ${formatInr(cheapest.totalPaise)} in total.`,
      );
  }
  if (criteria.maxEtaMinutes !== undefined) {
    const [fastest] = find({ ...criteria, maxEtaMinutes: undefined, sort: 'eta' }).matches;
    if (fastest)
      notes.push(
        `Too slow: the fastest match is ${fastest.dish.name} at ` +
          `${fastest.place.restaurant.name}, ${fastest.etaMinutes} minutes.`,
      );
  }
  return notes;
}

function summarize({ matches, blocked }: Found, places: number): string {
  const unsafe =
    blocked.length > 0
      ? ` ${count(blocked.length, 'more dish')} matched but are not safe for this user.`
      : '';
  const [best] = matches;
  if (!best) return `No safe dish matches this request.${unsafe}`;
  return (
    `${count(matches.length, 'dish')} at ${count(places, 'restaurant')}. Best: ${best.dish.name} at ` +
    `${best.place.restaurant.name}, ${formatInr(best.totalPaise)} in total, ${best.etaMinutes} min.${unsafe}`
  );
}
