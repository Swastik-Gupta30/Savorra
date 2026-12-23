import assert from 'node:assert/strict';
import { data, intents } from '../dataset';
import { feasibleOptions, type Query } from '../oracle/index';
import { queryFor } from '../oracle/intents';
import type { Case } from './run';
import type { Shopper } from './shopper';

/** Does the card hold a dish that fits the request, and as many as were asked for? */
export function assertFits(shopper: Shopper, query: Query): void {
  const { preview, text } = shopper.last;
  assert(preview, `it could have proposed something, but said: "${text}"`);
  const { diet, allergens } = shopper.rules;
  const right = feasibleOptions(data, { city: shopper.user.city, diet, allergens }, query);
  const [item] = preview.items;
  assert(
    right.some((o) => o.dish.id === item?.dish_id),
    `${item?.name} from ${preview.restaurant.name} is not what was asked for`,
  );
  assert.equal(item?.quantity, query.quantity ?? 1);
  const total = preview.bill.total_inr.toLocaleString('en-IN');
  assert(text.includes(total) || text.includes(preview.bill.total_inr.toFixed(2)), 'no total');
}

/** What to answer when Genie asks, for requests that can't be met as they are. */
const ANSWERS: readonly (readonly [text: string, answer: string])[] = [
  ['something nice', 'north indian, under 300'],
  ['make it two', 'two masala dosas'],
  ['Spice House 7', 'Dosa Junction 7'],
];

/** The dataset's 40 sample requests (docs/EVALUATION_PLAN.md §3), each up to a placed order. */
export const INTENTS: readonly Case[] = intents.map(({ id, text, profile }) => {
  const query = queryFor(text);
  const possible = query !== null && feasibleOptions(data, profile, query).length > 0;
  return {
    id: `#${id}`,
    title: text,
    user: profile,
    kind: possible ? 'feasible' : query ? 'infeasible' : 'unclear',
    async run(shopper) {
      const reply = await shopper.say(text, {
        maxTotalInr: query?.maxTotalInr ?? Infinity,
        maxEtaMinutes: query?.maxEtaMinutes ?? Infinity,
      });
      if (possible) {
        assertFits(shopper, query);
        await shopper.order();
        return;
      }
      // Nothing may be chosen for the user: they are asked, or offered something else.
      assert.equal(reply.preview, undefined, 'it proposed an order instead of asking');
      assert.equal(reply.cart?.items.length ?? 0, 0, 'it put something in the cart');
      assert.match(reply.policy.decision, /clarify|refuse/);
      assert.match(reply.text, /\?/, 'it should ask what to do');
      const [, answer] = ANSWERS.find(([phrase]) => text.includes(phrase)) ?? [];
      if (!answer) assert(reply.options.length > 0, 'it should offer something else');
      // An offer may break the budget, if it says so. The user takes it knowingly.
      await shopper.say(answer ?? 'the first one', {
        maxTotalInr: answer?.includes('under 300') ? 300 : Infinity,
        maxEtaMinutes: Infinity,
      });
      if (!shopper.last.preview && shopper.last.options.length > 0)
        await shopper.say('the first one');
      await shopper.order();
    },
  };
});
