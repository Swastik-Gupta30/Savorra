import { readFileSync } from 'node:fs';
import type { Profile, RawDish, RawRestaurant } from './oracle/index';

const load = <T>(file: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../data/twiggy_genie_v1/${file}`, import.meta.url), 'utf8'),
  ) as T[];

/** The raw dataset, which decides what is right. Our own database never does. */
export const data = {
  restaurants: load<RawRestaurant & { description: string }>('restaurants.json'),
  dishes: load<RawDish>('dishes.json'),
};

export type User = Profile & { budget?: number };
export const intents = load<{ id: number; text: string; profile: User }>('intents.json');
