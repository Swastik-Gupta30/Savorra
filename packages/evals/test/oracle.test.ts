import {
  CITIES,
  acceptsOrders,
  allergenConflicts,
  computeBill,
  computeEta,
  dietAllows,
  enrichDish,
  isServiceable,
  parseAllergens,
  parseOpeningHours,
  roadKm,
  rupeesToPaise,
  type Allergen,
  type Diet,
  type VegType,
} from '@twiggy/domain';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  allergensOf,
  cityCentre,
  dietOk,
  distanceKm,
  etaMinutes,
  feasibleOptions,
  totalPaise,
  type Profile,
  type RawDish,
  type RawRestaurant,
} from '../src/oracle/index';
import { queryFor } from '../src/oracle/intents';

const load = <T>(file: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../data/twiggy_genie_v1/${file}`, import.meta.url), 'utf8'),
  ) as T[];
const restaurants = load<RawRestaurant & { open_hours: string }>('restaurants.json');
const dishes = load<RawDish>('dishes.json');
const intents = load<{ id: number; text: string; profile: Profile }>('intents.json');
const restaurantById = new Map(restaurants.map((r) => [r.id, r]));

/** A dish as production sees it. */
const production = (d: RawDish) => ({
  name: d.name,
  vegType: d.veg_type as VegType,
  jainFriendly: d.jain_friendly,
  effectiveAllergens: enrichDish(d.name, d.allergens as Allergen[]).effectiveAllergens,
});

describe('production rules agree with the oracle', () => {
  it('on every city drop point', () => {
    for (const city of CITIES) expect(cityCentre(restaurants, city.name)).toEqual(city.center);
  });

  it('so that every restaurant delivers to its default drop point', () => {
    const outOfRange = restaurants.filter((r) => {
      const city = CITIES.find((c) => c.name === r.city) as (typeof CITIES)[number];
      return !isServiceable(r, r, roadKm(city.center, r));
    });
    expect(outOfRange.map((r) => r.id)).toEqual([]);
  });

  it('on distance, ETA and total for every dish, drop point and quantity 1 to 3', () => {
    const mismatches: string[] = [];
    let checked = 0;
    for (const { name: city, center } of CITIES) {
      const distances = new Map(
        restaurants.map((r) => [r.id, [roadKm(center, r), distanceKm(center, r)] as const]),
      );
      for (const d of dishes) {
        const [km, oracleKm] = distances.get(d.restaurant_id) as readonly [number, number];
        const eta = computeEta([d.prep_minutes], km).etaMinutes;
        if (km !== oracleKm || eta !== etaMinutes(d.prep_minutes, oracleKm))
          mismatches.push(`${city} ${d.id}: ${km} km ${eta} min`);
        for (const quantity of [1, 2, 3]) {
          const line = { unitPricePaise: rupeesToPaise(d.price), quantity };
          const { totalPaise: total } = computeBill([line], km);
          if (total !== totalPaise(d.price, quantity, oracleKm))
            mismatches.push(`${city} ${quantity}x ${d.id}: ${total}`);
          checked += 1;
        }
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(checked).toBe(54_000);
  });

  it('on diet and allergens for every dish', () => {
    for (const d of dishes) {
      const dish = production(d);
      for (const diet of ['nonveg', 'eggetarian', 'veg', 'jain'] as Diet[])
        if (dietAllows(diet, dish) !== dietOk(diet, d)) expect.fail(`${d.id} ${diet}`);
      expect([...dish.effectiveAllergens].sort()).toEqual([...new Set(allergensOf(d))].sort());
    }
  });

  it.each(intents)('on the options for sample request $id: $text', ({ text, profile }) => {
    const query = queryFor(text);
    if (!query) return;
    const { center } = CITIES.find((c) => c.name === profile.city) as (typeof CITIES)[number];
    const avoid = parseAllergens(profile.allergens);
    const { quantity = 1, maxTotalInr = Infinity, maxEtaMinutes = Infinity } = query;
    const ours = dishes.filter((d) => {
      const r = restaurantById.get(d.restaurant_id) as (typeof restaurants)[number];
      const km = roadKm(center, r);
      const line = { unitPricePaise: rupeesToPaise(d.price), quantity };
      return (
        isServiceable(profile, r, km) &&
        acceptsOrders(
          { isOpen: r.is_open, hours: parseOpeningHours(r.open_hours) },
          { at: new Date(), enforceSchedule: false },
        ) &&
        (query.matches?.(d, r) ?? true) &&
        dietAllows(profile.diet as Diet, production(d)) &&
        allergenConflicts(production(d), avoid).length === 0 &&
        computeEta([d.prep_minutes], km).etaMinutes <= maxEtaMinutes &&
        computeBill([line], km).totalPaise <= maxTotalInr * 100
      );
    });
    const oracle = feasibleOptions({ restaurants, dishes }, profile, query);
    expect(ours.map((d) => d.id).sort()).toEqual(oracle.map((o) => o.dish.id).sort());
  });
});

describe('the oracle reproduces docs/EVALUATION_PLAN.md §3.1', () => {
  // Number of feasible options per sample request; null means the agent must ask.
  const EXPECTED: Record<number, number | null> = {
    1: 1,
    2: 108,
    3: 0,
    4: null,
    5: 0,
    6: 0,
    7: 138,
    8: 23,
    9: 82,
    10: 0,
    11: null,
    12: 0,
    13: 6,
    14: 115,
    15: 0,
    16: 127,
    17: 0,
    18: null,
    19: 0,
    20: 0,
    21: 140,
    22: 20,
    23: 105,
    24: 0,
    25: null,
    26: 0,
    27: 11,
    28: 86,
    29: 0,
    30: 111,
    31: 0,
    32: null,
    33: 0,
    34: 0,
    35: 168,
    36: 26,
    37: 133,
    38: 0,
    39: null,
    40: 0,
  };

  it('counts the feasible options for all 40 requests', () => {
    const counts = intents.map(({ id, text, profile }) => {
      const query = queryFor(text);
      return [id, query && feasibleOptions({ restaurants, dishes }, profile, query).length];
    });
    expect(Object.fromEntries(counts)).toEqual(EXPECTED);
  });

  it('finds the single answer to request 1', () => {
    const [intent] = intents;
    const query = queryFor(intent?.text ?? '');
    const [only] = feasibleOptions(
      { restaurants, dishes },
      intent?.profile as Profile,
      query ?? {},
    );
    expect(only).toMatchObject({ dish: { id: 'D2707' }, km: 5.33, eta: 29, total: 12060 });
  });
});
