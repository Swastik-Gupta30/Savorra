import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { foodOf } from '../apps/web/src/lib/dishes';
import { SAMPLES } from '../apps/web/src/lib/samples';

const read = (file: string) =>
  JSON.parse(
    readFileSync(new URL(`../data/twiggy_genie_v1/${file}`, import.meta.url), 'utf8'),
  ) as unknown;
const dishes = read('dishes.json') as {
  name: string;
  restaurant_id: string;
  price: number;
  allergens: string[];
}[];
const restaurants = read('restaurants.json') as { id: string; name: string }[];
const kinds = [...new Set(dishes.map((dish) => dish.name.replace(/ \(.*$/, '')))];

describe('the dishes in the web app', () => {
  it('has a drawing for every kind of dish on the menus, each its own', () => {
    expect(kinds.filter((kind) => foodOf(kind) === null)).toEqual([]);
    const drawings = kinds.map((kind) => JSON.stringify(foodOf(kind)));
    expect(new Set(drawings).size).toBe(kinds.length);
  });

  it.each(SAMPLES)('shows the real price and allergens of $dish on the welcome page', (sample) => {
    const place = restaurants.find((r) => r.name === sample.place);
    const real = dishes.find(
      (dish) =>
        dish.restaurant_id === place?.id &&
        dish.name.startsWith(sample.dish) &&
        dish.price === sample.item,
    );
    expect(real?.allergens.toSorted()).toEqual(sample.contains.toSorted());
    expect(sample.gst).toBeCloseTo(sample.item * 0.05, 2);
    const { item, gst, delivery, platform, total } = sample;
    expect(item + gst + delivery + platform).toBeCloseTo(total, 2);
  });
});
