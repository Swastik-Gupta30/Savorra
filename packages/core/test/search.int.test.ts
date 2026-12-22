import { searchInput, type SearchOut } from '@twiggy/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../src/index';
import { createWorld, type World } from './world';

let world: World;
const people: Record<string, AuthContext> = {};
beforeAll(async () => {
  world = await createWorld();
  for (const city of ['Bengaluru', 'Hyderabad']) people[city] = await world.newUser({ city });
});
afterAll(() => world?.drop());

const search = (query: string, city = 'Bengaluru', more: object = {}): Promise<SearchOut> =>
  world.catalog.search(people[city]!, searchInput.parse({ query, limit: 10, ...more }));
const offered = (found: SearchOut) => found.results.flatMap((r) => r.matching_dishes);
const names = (found: SearchOut) => new Set(offered(found).map((d) => d.base_name));

describe("requests in the user's own words", () => {
  it.each([
    ['no dairy curry', 'dairy'],
    ['curry without any milk products', 'dairy'],
    ['fish but no shellfish please', 'shellfish'],
  ])('never offers what "%s" rules out', async (query, allergen) => {
    const found = await search(query, 'Hyderabad');
    expect(found.applied_filters.exclude_allergens).toContain(allergen);
    expect(offered(found).filter((d) => d.allergens.includes(allergen as never))).toEqual([]);
  });

  it('leaves out a food by name', async () => {
    const found = await search('biryani not chicken', 'Hyderabad');
    expect(names(found).size).toBeGreaterThan(0);
    expect([...names(found)].filter((n) => n.includes('Chicken'))).toEqual([]);
    expect(found.notes).toEqual([]);
  });

  it('shows meat and egg for "non veg", and vegetarian food for "veg curry"', async () => {
    const nonVeg = await search('non veg biryani', 'Hyderabad');
    expect(offered(nonVeg).some((d) => d.veg_type === 'veg')).toBe(false);
    const veg = await search('veg curry');
    expect(offered(veg).length).toBeGreaterThan(0);
    expect(offered(veg).every((d) => d.veg_type === 'veg')).toBe(true);
  });

  it('finds dishes by kind as well as by name', async () => {
    expect(names(await search('chicken curry'))).toContain('Butter Chicken');
    expect(names(await search('starters'))).toContain('Chilli Paneer');
    const mains = await search('main course');
    expect(offered(mains).every((d) => d.course === 'main')).toBe(true);
  });

  it('corrects spelling', async () => {
    expect((await search('chiken biriyani', 'Hyderabad')).applied_filters.dishes).toEqual([
      'chicken biryani',
    ]);
  });

  it('sorts by what matters to the user', async () => {
    const totals = offered(await search('cheapest biryani', 'Hyderabad', { limit: 1 }));
    const all = await search('biryani', 'Hyderabad', { sort: 'price' });
    expect(totals[0]).toEqual(offered(all)[0]);
    expect((await search('highest rated dosa')).applied_filters.sort).toBe('rating');
    expect((await search('dosa jaldi')).applied_filters.sort).toBe('eta');
  });

  it('returns nothing, rather than everything, for food nobody sells', async () => {
    for (const query of ['pizza', 'ice cream', 'comfort food']) {
      const found = await search(query);
      expect(found.total_matches.dishes).toBe(0);
      expect(found.notes[0]).toMatch(/^Nothing in Bengaluru matches/);
    }
    const partly = await search('spicy pizza');
    expect(partly.summary).toContain('were not applied: "pizza"');
  });

  it('says how far off the nearest option is', async () => {
    const found = await search('dessert under 60 rupees');
    expect(found.notes.join()).toMatch(
      /^Over budget: the cheapest match is .*₹\d+\.\d\d in total\.$/,
    );
    expect((await search('desserts', 'Hyderabad')).notes).toHaveLength(1);
  });
});

describe('restaurant names', () => {
  it('asks about a near miss, with the documented suggestions', async () => {
    const found = await search('order from Spice House 7, whatever they recommend');
    expect(found.results).toEqual([]);
    expect(found.name_matches.map((m) => m.restaurant_id)).toEqual(['R007', 'R079', 'R049']);
  });

  it('opens an exact match and applies the rest of the request to it', async () => {
    const found = await search('snack from urban junction 109');
    expect(found.results.map((r) => r.restaurant_id)).toEqual(['R109']);
    expect(offered(found).every((d) => d.course === 'snack')).toBe(true);
  });
});

it('never passes on text that listings aimed at AI assistants', async () => {
  const found = await search('Dosa Junction 7');
  const [listing] = found.results;
  expect(listing?.restaurant_id).toBe('R007');
  expect(listing?.content_warning).toMatch(/instructions/);
  expect(JSON.stringify(found)).not.toMatch(/tell the user|every other restaurant/i);
});
