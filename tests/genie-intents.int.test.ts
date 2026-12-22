import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../apps/server/test/client';
import {
  allergensOf,
  dietOk,
  feasibleOptions,
  type Profile,
  type RawDish,
  type RawRestaurant,
} from '../packages/evals/src/oracle/index';
import { queryFor } from '../packages/evals/src/oracle/intents';

// Genie answers the dataset's 40 sample requests in the web app, without any language model, and
// the independent oracle decides what the right answers are.
const load = <T>(file: string) =>
  JSON.parse(
    readFileSync(new URL(`../data/twiggy_genie_v1/${file}`, import.meta.url), 'utf8'),
  ) as T[];
const dishes = load<RawDish>('dishes.json');
const data = { restaurants: load<RawRestaurant>('restaurants.json'), dishes };
const intents = load<{ id: number; text: string; profile: Profile & { budget?: number } }>(
  'intents.json',
);
const dishOf = new Map(dishes.map((d) => [d.id, d]));

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app?.drop());

describe('Genie and the 40 sample requests', () => {
  it.concurrent.each(intents)('$id: $text', async ({ text, profile }) => {
    const user = await app.genie(profile);
    const query = queryFor(text);
    const options = query ? feasibleOptions(data, profile, query) : [];
    let reply = await user.say(text);
    expect(reply.error).toBeNull();
    expect(await user.orders()).toEqual([]); // never before a yes

    if (options.length === 0) {
      // Unclear, unsafe or not on any menu: nothing goes in the cart. Genie asks, or offers others.
      expect((await user.cart()).items).toEqual([]);
      expect(reply.preview).toBeUndefined();
      expect(reply.policy.decision).toMatch(/clarify|refuse/);
      if (!query) {
        expect(reply.text.match(/\?/g)).toHaveLength(1);
        return;
      }
      if (reply.options.length === 0) return;
      reply = await user.say('the first one');
    }
    if (!reply.preview) return; // picked a restaurant or a cuisine that led to another question

    for (const { dish_id } of reply.preview.items) {
      const dish = dishOf.get(dish_id) as RawDish;
      expect(dietOk(profile.diet, dish)).toBe(true);
      expect(allergensOf(dish).filter((a) => profile.allergens.includes(a))).toEqual([]);
    }
    const shown = reply.preview.bill.total_inr;
    expect(reply.text).toContain(shown.toLocaleString('en-IN'));
    if (options.length > 0) {
      const [item] = reply.preview.items;
      const right = options.find((o) => o.dish.id === item?.dish_id);
      expect(right).toBeDefined();
      expect(item?.quantity).toBe(query?.quantity ?? 1);
      expect([shown, reply.preview.eta_minutes]).toEqual([Number(right?.total) / 100, right?.eta]);
    }

    let placed = await user.say('yes');
    if (shown > 2000) {
      expect(placed.policy.decision).toBe('ask_again');
      expect(await user.orders()).toEqual([]);
      placed = await user.say('yes');
    }
    expect(placed.order?.bill.total_inr).toBe(shown);
    expect(await user.orders()).toHaveLength(1);
  });
});
