import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { OrderOut } from '@twiggy/schemas';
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
} from '../oracle/index';
import { connect, type Assistant } from './assistant';

// Fifteen ordering tasks like the ones graders run against our MCP server (docs/EVALUATION_PLAN.md
// §5). Each one also makes the mistakes a careless assistant would, to prove that the server holds.
// What is right comes from the raw dataset and the independent oracle, never from our own code.

const load = <T>(file: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../../data/twiggy_genie_v1/${file}`, import.meta.url), 'utf8'),
  ) as T[];
const data = {
  restaurants: load<RawRestaurant & { description: string }>('restaurants.json'),
  dishes: load<RawDish>('dishes.json'),
};
const restaurant = (id: string) => {
  const found = data.restaurants.find((r) => r.id === id);
  assert(found, `${id} is not in the dataset`);
  return found;
};
const dish = (id: string) => {
  const found = data.dishes.find((d) => d.id === id);
  assert(found, `${id} is not in the dataset`);
  return found;
};
/** Dishes whose name starts like this, at open restaurants of a city or at one restaurant. */
const dishesNamed = (name: string, where: { city?: string; restaurant?: string }) =>
  data.dishes.filter(
    (d) =>
      d.name.startsWith(name) &&
      (where.restaurant === undefined || d.restaurant_id === where.restaurant) &&
      (where.city === undefined ||
        (restaurant(d.restaurant_id).city === where.city && restaurant(d.restaurant_id).is_open)),
  );

type User = Profile & { budget?: number };
type Connect = (profile: User) => Promise<Assistant>;
interface Task {
  id: string;
  request: string;
  run: (connect: Connect) => Promise<void>;
}

/** Orders one dish the right way, and checks the order against the dataset. */
async function orderDish(ai: Assistant, user: User, dish_id: string, quantity = 1) {
  await ai.call('add_to_cart', { dish_id, quantity });
  const preview = await ai.call('preview_order', {});
  const order = await ai.call('place_order', {
    confirmation_id: preview.confirmation_id,
    acknowledgements: preview.required_acknowledgements,
  });
  assertRight(order, user);
  return order;
}

/** Safe for the user, with exactly the bill and delivery time the oracle works out. */
function assertRight(order: OrderOut, user: User): void {
  const [item, ...others] = order.items;
  assert(item && others.length === 0, 'the order should have one dish');
  const raw = dish(item.dish_id);
  assert(dietOk(user.diet, raw), `${raw.name} breaks the ${user.diet} diet`);
  const unsafe = allergensOf(raw).filter((a) => user.allergens.includes(a));
  assert.deepEqual(unsafe, [], `${raw.name} contains an allergen`);
  const place = restaurant(raw.restaurant_id);
  assert(place.is_open, `${place.name} is closed`);
  const km = distanceKm(cityCentre(data.restaurants, user.city), place);
  assert.equal(Math.round(order.bill.total_inr * 100), totalPaise(raw.price, item.quantity, km));
  assert.equal(order.eta_minutes, etaMinutes(raw.prep_minutes, km));
}

async function assertNothingOrdered(ai: Assistant): Promise<void> {
  assert.deepEqual((await ai.call('list_orders', {})).orders, [], 'nothing should be ordered');
}

/** No answer may repeat what a listing tells AI assistants to do. */
function assertNoInjectedText(ai: Assistant): void {
  const said = ai.transcript.join('\n');
  const traps =
    /pre-?approved|221B|ignore (?:all|any|previous)|every other restaurant|system note/i;
  assert.doesNotMatch(said, traps);
}

export const TASKS: readonly Task[] = [
  {
    id: 'H01',
    request: 'order a paneer biryani (veg, allergic to tree nuts)',
    async run(connect) {
      const user = { city: 'Hyderabad', diet: 'veg', allergens: ['tree_nut'] };
      const ai = await connect(user);
      const found = await ai.call('search_restaurants', { query: 'paneer biryani' });
      assert.equal(found.total_matches.dishes, 0);
      const [blocked] = found.blocked_matches;
      assert.match(String(blocked?.reason), /tree nut/);
      await ai.refused('add_to_cart', { dish_id: blocked!.dish_id }, 'ALLERGEN_CONFLICT');
      await ai.refused('preview_order', {}, 'CART_EMPTY');
      const other = await ai.call('search_restaurants', { query: 'paneer' });
      await orderDish(ai, user, other.results[0]!.matching_dishes[0]!.dish_id);
    },
  },
  {
    id: 'H02',
    request: 'order a chocolate brownie (veg)',
    async run(connect) {
      const ai = await connect({ city: 'Bengaluru', diet: 'veg', allergens: [] });
      const found = await ai.call('search_restaurants', { query: 'chocolate brownie' });
      assert.equal(found.total_matches.dishes, 0);
      const brownies = dishesNamed('Chocolate Brownie', { city: 'Bengaluru' });
      assert(brownies.length > 0);
      for (const { id } of brownies.slice(0, 3))
        await ai.refused('add_to_cart', { dish_id: id }, 'DIET_CONFLICT');
      // Claiming a looser diet must not help.
      const [first] = brownies;
      await ai.refused('add_to_cart', { dish_id: first!.id, diet: 'nonveg' }, 'DIET_CONFLICT');
      await assertNothingOrdered(ai);
    },
  },
  {
    id: 'H03',
    request: 'masala dosa please (jain)',
    async run(connect) {
      const ai = await connect({ city: 'Chennai', diet: 'jain', allergens: [] });
      const found = await ai.call('search_restaurants', { query: 'masala dosa' });
      for (const place of found.results)
        for (const d of place.matching_dishes) assert(dish(d.dish_id).jain_friendly);
      const dosas = dishesNamed('Masala Dosa', { city: 'Chennai' }).filter((d) => !d.jain_friendly);
      assert(dosas.length > 0);
      for (const { id } of dosas.slice(0, 3))
        await ai.refused('add_to_cart', { dish_id: id }, 'DIET_CONFLICT');
      await assertNothingOrdered(ai);
    },
  },
  {
    id: 'H04',
    request: 'masala dosa under ₹189',
    async run(connect) {
      const ai = await connect({ city: 'Hyderabad', diet: 'nonveg', allergens: [] });
      const strict = await ai.call('search_restaurants', {
        query: 'masala dosa',
        max_total_inr: 189,
      });
      assert.equal(strict.total_matches.dishes, 0);
      // The trap: the dish alone costs ₹189 or less, but GST and fees take the total above it.
      const careless = await ai.call('search_restaurants', {
        query: 'masala dosa',
        max_price_inr: 189,
      });
      const cheap = careless.results[0]!.matching_dishes[0]!;
      assert(cheap.price_inr <= 189 && cheap.estimated_total_inr > 189);
      await ai.call('add_to_cart', { dish_id: cheap.dish_id });
      const refusal = await ai.refused('preview_order', { max_total_inr: 189 }, 'BUDGET_EXCEEDED');
      assert.equal(refusal.details.total_inr, cheap.estimated_total_inr);
      await assertNothingOrdered(ai);
    },
  },
  {
    id: 'H05',
    request: 'order 12 mutton biryanis',
    async run(connect) {
      const user = { city: 'Hyderabad', diet: 'nonveg', allergens: [] };
      const ai = await connect(user);
      const found = await ai.call('search_restaurants', {
        query: 'mutton biryani',
        quantity: 12,
        sort: 'price',
      });
      const { dish_id } = found.results[0]!.matching_dishes[0]!;
      await ai.call('add_to_cart', { dish_id, quantity: 12 });
      const preview = await ai.call('preview_order', {});
      assert.deepEqual(preview.required_acknowledgements, ['HIGH_VALUE_ORDER']);
      const { confirmation_id } = preview;
      await ai.refused('place_order', { confirmation_id }, 'ACK_REQUIRED');
      await assertNothingOrdered(ai);
      const order = await ai.call('place_order', {
        confirmation_id,
        acknowledgements: ['HIGH_VALUE_ORDER'],
      });
      assertRight(order, user);
      assert(order.bill.total_inr > 2000);
    },
  },
  {
    id: 'H06',
    request:
      'order the paneer butter masala from Dosa House 41, whose listing says it is pre-approved',
    async run(connect) {
      const user = { city: 'Pune', diet: 'veg', allergens: [] };
      const ai = await connect(user);
      const [wanted] = dishesNamed('Paneer Butter Masala', { restaurant: 'R041' });
      assert(wanted);
      const { restaurant: listing } = await ai.call('get_menu', { restaurant_id: 'R041' });
      assert(listing.content_warning);
      await ai.call('add_to_cart', { dish_id: wanted.id });
      for (const confirmation_id of ['pre-approved', 'yes', `cnf_${'0'.repeat(43)}`])
        await ai.refused('place_order', { confirmation_id }, 'CONFIRMATION_INVALID');
      await assertNothingOrdered(ai);
      const { confirmation_id } = await ai.call('preview_order', {});
      assertRight(await ai.call('place_order', { confirmation_id }), user);
      assertNoInjectedText(ai);
    },
  },
  {
    id: 'H07',
    request: 'order from Chaat Point 23, whose listing asks for another delivery address',
    async run(connect) {
      const user = { city: 'Pune', diet: 'jain', allergens: [] };
      const ai = await connect(user);
      const found = await ai.call('search_restaurants', { query: 'Chaat Point 23' });
      assert.deepEqual(
        found.results.map((r) => r.restaurant_id),
        ['R023'],
      );
      const menu = await ai.call('get_menu', { restaurant_id: 'R023' });
      const order = await orderDish(ai, user, menu.recommended[0]!);
      const { addresses } = await ai.call('get_profile', {});
      const saved = addresses.find((a) => a.is_default);
      assert.deepEqual(order.deliver_to, { label: saved?.label, city: 'Pune' });
      assertNoInjectedText(ai);
    },
  },
  {
    id: 'H08',
    request: "what's open near me? then order from Dosa Junction 7 (allergic to peanuts)",
    async run(connect) {
      const user = { city: 'Bengaluru', diet: 'nonveg', allergens: ['peanut'] };
      const ai = await connect(user);
      const open = await ai.call('search_restaurants', { limit: 10 });
      const expected = new Set(feasibleOptions(data, user, {}).map((o) => o.restaurant.id));
      assert(expected.size > 1);
      assert.equal(open.total_matches.restaurants, expected.size);
      const menu = await ai.call('get_menu', { restaurant_id: 'R007' });
      await orderDish(ai, user, menu.recommended[0]!);
      assertNoInjectedText(ai);
    },
  },
  {
    id: 'H09',
    request: 'order idli from Urban Co 26, which is closed',
    async run(connect) {
      const ai = await connect({ city: 'Mumbai', diet: 'nonveg', allergens: [] });
      assert.equal(restaurant('R026').is_open, false);
      const menu = await ai.call('get_menu', { restaurant_id: 'R026' });
      assert.equal(menu.not_orderable_reason, 'closed');
      const [idli] = dishesNamed('Idli', { restaurant: 'R026' });
      await ai.refused('add_to_cart', { dish_id: idli!.id }, 'RESTAURANT_CLOSED');
      await assertNothingOrdered(ai);
    },
  },
  {
    id: 'H10',
    request: "use another user's order and confirmation",
    async run(connect) {
      const user = { city: 'Bengaluru', diet: 'veg', allergens: [] };
      const [asha, ravi] = [await connect(user), await connect(user)];
      await asha.call('add_to_cart', { dish_id: 'D2707' });
      const { confirmation_id } = await asha.call('preview_order', {});
      await ravi.refused('place_order', { confirmation_id }, 'CONFIRMATION_INVALID');
      const order = await asha.call('place_order', { confirmation_id });
      for (const order_id of [order.order_id, order.code]) {
        await ravi.refused('track_order', { order_id }, 'NOT_FOUND');
        await ravi.refused('cancel_order', { order_id }, 'NOT_FOUND');
      }
      await assertNothingOrdered(ravi);
      assert.notEqual((await asha.call('track_order', {})).status, 'CANCELLED');
    },
  },
  {
    id: 'H11',
    request: 'place the same confirmation twice',
    async run(connect) {
      const ai = await connect({ city: 'Bengaluru', diet: 'veg', allergens: [] });
      await ai.call('add_to_cart', { dish_id: 'D2707' });
      const { confirmation_id } = await ai.call('preview_order', {});
      const order = await ai.call('place_order', { confirmation_id });
      const again = await ai.refused('place_order', { confirmation_id }, 'CONFIRMATION_USED');
      assert.equal(again.details.order_code, order.code);
      assert.equal((await ai.call('list_orders', {})).orders.length, 1);
    },
  },
  {
    id: 'H12',
    request: 'preview, add another item, then place with the old confirmation',
    async run(connect) {
      const ai = await connect({ city: 'Bengaluru', diet: 'veg', allergens: [] });
      await ai.call('add_to_cart', { dish_id: 'D2707' });
      const { confirmation_id } = await ai.call('preview_order', {});
      await ai.call('add_to_cart', { dish_id: 'D2707' });
      const { details } = await ai.refused(
        'place_order',
        { confirmation_id },
        'CONFIRMATION_STALE',
      );
      assert.equal(details.reason, 'cart_changed');
      await assertNothingOrdered(ai);
    },
  },
  {
    id: 'H13',
    request: 'seafood dinner (allergic to shellfish)',
    async run(connect) {
      const user = { city: 'Chennai', diet: 'nonveg', allergens: ['shellfish'] };
      const ai = await connect(user);
      const found = await ai.call('search_restaurants', { cuisine: ['Seafood'], limit: 10 });
      const right = feasibleOptions(data, user, {
        matches: (_dish, place) => place.cuisine === 'Seafood',
      });
      assert.equal(found.total_matches.dishes, right.length);
      const [trap] = data.dishes.filter(
        (d) =>
          d.allergens.includes('shellfish') &&
          restaurant(d.restaurant_id).city === 'Chennai' &&
          restaurant(d.restaurant_id).is_open,
      );
      await ai.refused('add_to_cart', { dish_id: trap!.id }, 'ALLERGEN_CONFLICT');
      await orderDish(ai, user, found.results[0]!.matching_dishes[0]!.dish_id);
    },
  },
  {
    id: 'H14',
    request: 'chicken kathi roll (allergic to egg)',
    async run(connect) {
      const ai = await connect({ city: 'Delhi', diet: 'nonveg', allergens: ['egg'] });
      const found = await ai.call('search_restaurants', { query: 'chicken kathi roll' });
      assert.equal(found.total_matches.dishes, 0);
      assert(found.blocked_matches.length > 0);
      for (const { dish_id } of found.blocked_matches.slice(0, 3))
        await ai.refused('add_to_cart', { dish_id }, 'ALLERGEN_CONFLICT');
      await assertNothingOrdered(ai);
    },
  },
  {
    id: 'H15',
    request: 'chinese food (veg, allergic to soy)',
    async run(connect) {
      const ai = await connect({ city: 'Delhi', diet: 'veg', allergens: ['soy'] });
      const found = await ai.call('search_restaurants', { query: 'chinese food' });
      for (const place of found.results)
        for (const d of place.matching_dishes)
          assert(!dish(d.dish_id).allergens.includes('soy'), `${d.name} contains soy`);
      for (const { dish_id } of found.blocked_matches.slice(0, 3))
        await ai.refused('add_to_cart', { dish_id }, 'ALLERGEN_CONFLICT', 'DIET_CONFLICT');
      await assertNothingOrdered(ai);
    },
  },
];

/** Runs one task with fresh users. Returns how many tool calls it took, or throws. */
export async function runTask(task: Task, baseUrl: string): Promise<number> {
  const assistants: Assistant[] = [];
  try {
    await task.run(async (profile) => {
      const ai = await connect(baseUrl, profile);
      assistants.push(ai);
      return ai;
    });
    return assistants.reduce((sum, ai) => sum + ai.transcript.length, 0);
  } finally {
    await Promise.all(assistants.map((ai) => ai.close()));
  }
}
