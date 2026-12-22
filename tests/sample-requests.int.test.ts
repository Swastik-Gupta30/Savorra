import { createServices, type AuthContext, type Services } from '@twiggy/core';
import { readDataset, seedCatalog } from '@twiggy/db';
import { createTestDatabase } from '@twiggy/db/testing';
import {
  addToCartInput,
  evalTokenInput,
  placeOrderInput,
  previewInput,
  searchInput,
} from '@twiggy/schemas';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  feasibleOptions,
  type Profile,
  type RawDish,
  type RawRestaurant,
} from '../packages/evals/src/oracle/index';
import { queryFor } from '../packages/evals/src/oracle/intents';

// The dataset's 40 sample requests, answered by the real search from the user's own words and
// ordered through the real checkout. The independent oracle decides what the right answers are.
const load = <T>(file: string) =>
  JSON.parse(
    readFileSync(new URL(`../data/twiggy_genie_v1/${file}`, import.meta.url), 'utf8'),
  ) as T[];
const data = {
  restaurants: load<RawRestaurant>('restaurants.json'),
  dishes: load<RawDish>('dishes.json'),
};
const intents = load<{ id: number; text: string; profile: Profile }>('intents.json');

let services: Services;
let drop: (() => Promise<void>) | undefined;
beforeAll(async () => {
  const test = await createTestDatabase();
  drop = test.drop;
  await seedCatalog(test.db, await readDataset());
  services = createServices({
    db: test.db,
    now: () => new Date(),
    config: {
      timeScale: 20,
      enforceSchedule: false,
      confirmationTtlSeconds: 300,
      evalTokenTtlDays: 7,
    },
  });
});
afterAll(() => drop?.());

describe('the 40 sample requests', () => {
  it.each(intents)('$id: $text', async ({ text, profile }) => {
    const { token } = await services.accounts.createEvalUser(evalTokenInput.parse(profile));
    const ctx = (await services.accounts.authenticate(token)) as AuthContext;
    const query = queryFor(text);
    if (!query) return; // too vague to search for: the agent must ask

    const options = feasibleOptions(data, profile, query);
    const right = new Map(options.map((o) => [o.dish.id, o]));
    const found = await services.catalog.search(ctx, searchInput.parse({ query: text, limit: 10 }));
    const offered = found.results.flatMap((r) => r.matching_dishes);
    const wrong = offered.filter((d) => !right.has(d.dish_id)).map((d) => `${d.dish_id} ${d.name}`);
    expect(wrong).toEqual([]);
    expect(offered.length > 0).toBe(options.length > 0);
    const [best] = offered;
    if (!best) return;

    const { quantity = 1, maxTotalInr, maxEtaMinutes } = query;
    expect(found.applied_filters.quantity).toBe(quantity);
    await services.cart.add(ctx, addToCartInput.parse({ dish_id: best.dish_id, quantity }));
    const preview = await services.checkout.preview(
      ctx,
      previewInput.parse({ max_total_inr: maxTotalInr, max_eta_minutes: maxEtaMinutes }),
    );
    const order = await services.checkout.place(
      ctx,
      placeOrderInput.parse({
        confirmation_id: preview.confirmation_id,
        acknowledgements: preview.required_acknowledgements,
      }),
    );
    const answer = right.get(best.dish_id);
    expect([order.bill.total_inr, order.eta_minutes]).toEqual([
      Number(answer?.total) / 100,
      answer?.eta,
    ]);
  });
});
