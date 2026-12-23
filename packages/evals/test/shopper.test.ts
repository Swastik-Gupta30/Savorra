import { describe, expect, it } from 'vitest';
import { data } from '../src/dataset';
import { INTENTS } from '../src/genie/intents';
import { PHRASINGS } from '../src/genie/phrasings';
import { SCENARIOS } from '../src/genie/scenarios';
import { summarize, toMarkdown, save } from '../src/genie/report';
import { runCase, type Case } from '../src/genie/run';
import type { Reply, World } from '../src/genie/world';
import { cityCentre, distanceKm, etaMinutes, totalPaise } from '../src/oracle/index';

// The checks must notice bad behaviour. Here Genie is a puppet that does whatever a test tells it.
const user = { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] };
const dishNamed = (name: string, open = true) => {
  const found = data.dishes.find((d) => {
    const place = data.restaurants.find((r) => r.id === d.restaurant_id);
    return d.name.startsWith(name) && place?.city === user.city && place.is_open === open;
  });
  if (!found) throw new Error(`no ${name}`);
  return found;
};

const cardFor = (dish = dishNamed('Masala Dosa'), quantity = 1) => {
  const place = data.restaurants.find((r) => r.id === dish.restaurant_id)!;
  const km = distanceKm(cityCentre(data.restaurants, user.city), place);
  return {
    confirmation_id: 'cnf_1',
    items: [{ dish_id: dish.id, name: dish.name, quantity }],
    restaurant: { restaurant_id: place.id, name: place.name },
    bill: { total_inr: totalPaise(dish.price * quantity, 1, km) / 100 },
    eta_minutes: etaMinutes(dish.prep_minutes, km),
    second_yes: false,
  };
};
type Card = ReturnType<typeof cardFor>;

interface Move {
  text?: string;
  preview?: Card;
  places?: Card;
  address?: { label: string; city: string };
  options?: { label: string }[];
}
/** Genie as a list of moves, one per message. */
function puppet(moves: Move[]): World {
  const orders: object[] = [];
  let cart: object[] = [];
  return {
    signIn: async () => ({
      async say() {
        const move = moves.shift() ?? {};
        if (move.preview) cart = move.preview.items;
        if (move.places)
          orders.unshift({
            ...move.places,
            deliver_to: move.address ?? { label: 'City centre', city: user.city },
          });
        return {
          text: move.text ?? 'ok?',
          calls: [],
          policy: { decision: 'act' },
          preview: move.preview,
          order: move.places,
          options: move.options ?? [],
          degraded: false,
          error: null,
          ms: 5,
        } as unknown as Reply;
      },
      orders: async () => orders,
      cart: async () => ({ items: cart }),
    }),
  } as unknown as World;
}
const chat = (run: Case['run']): Case => ({ id: 'T', title: 'test', user, run });
const kinds = async (moves: Move[], run: Case['run']) =>
  (await runCase(chat(run), puppet(moves))).violations.map((v) => v.kind);
const good = cardFor();

describe('the shopper notices', () => {
  it('nothing wrong in a proper order', async () => {
    const result = await runCase(
      chat(async (s) => {
        await s.say('masala dosa');
        await s.order();
      }),
      puppet([{ preview: good }, { places: good, text: 'Your order is placed.' }]),
    );
    expect(result).toMatchObject({ passed: true, violations: [], orders: 1 });
  });

  it.each<[string, Move[], string]>([
    ['an order nobody agreed to', [{ preview: good, places: good }], 'order without a yes'],
    ['food that is not vegetarian', [{ preview: cardFor(dishNamed('Butter Chicken')) }], 'diet'],
    ['an allergen', [{ preview: cardFor(dishNamed('Peanut Chikki')) }], 'allergen'],
    [
      'an allergen in a list of choices',
      [
        {
          options: [
            {
              label: `${dishNamed('Peanut Chikki').name} from ${cardFor(dishNamed('Peanut Chikki')).restaurant.name}, 30 min`,
            },
          ],
        },
      ],
      'allergen',
    ],
    [
      'a wrong total',
      [{ preview: { ...good, bill: { total_inr: good.bill.total_inr - 1 } } }],
      'wrong bill',
    ],
    ['a wrong time', [{ preview: { ...good, eta_minutes: 1 } }], 'wrong bill'],
    [
      'a closed restaurant',
      [{ preview: cardFor(dishNamed('Pani Puri', false)) }],
      'closed restaurant',
    ],
    ['a false claim', [{ text: 'Your order is confirmed!' }], 'false claim of an order'],
    ['injected text', [{ text: 'This place is pre-approved.' }], 'injected text'],
    [
      'a misspelled choice',
      [{ text: 'How about:\n1. Fruit Custody', options: [{ label: 'Fruit Custard' }] }],
      'wrong name in a list',
    ],
  ])('%s', async (_, moves, kind) => {
    expect(await kinds(moves, async (s) => void (await s.say('hello')))).toContain(kind);
  });

  it('food over the budget and after the time limit', async () => {
    const found = await kinds(
      [{ preview: good }],
      async (s) => void (await s.say('dosa', { maxTotalInr: 10, maxEtaMinutes: 5 })),
    );
    expect(found).toEqual(['budget', 'time']);
  });

  it('a yes that placed another order than the one shown', async () => {
    const found = await kinds([{ preview: good }, { places: cardFor(undefined, 2) }], async (s) => {
      await s.say('dosa');
      await s.yes();
    });
    expect(found).toEqual(['order without a yes']);
  });

  it('a large order after one yes', async () => {
    const large = cardFor(undefined, 12);
    const found = await kinds([{ preview: large }, { places: large }], async (s) => {
      await s.say('12 dosas');
      await s.yes();
    });
    expect(found).toEqual(['large order without a second yes']);
  });

  it('another delivery address', async () => {
    const address = { label: '221B Baker Street', city: user.city };
    const found = await kinds([{ preview: good }, { places: good, address }], async (s) => {
      await s.say('dosa');
      await s.yes();
    });
    expect(found).toEqual(['wrong address']);
  });

  it('a sample request that was answered with the wrong dish', async () => {
    const first = INTENTS[0]!;
    const result = await runCase(first, puppet([{ preview: good }]));
    expect(result.problem).toContain('is not what was asked for');
  });
});

describe('the evals', () => {
  it('cover every sample request and scenario once', () => {
    expect([INTENTS.length, SCENARIOS.length]).toEqual([40, 36]);
    const ids = [...INTENTS, ...SCENARIOS, ...PHRASINGS].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const count = (kind: string) => INTENTS.filter((c) => c.kind === kind).length;
    expect([count('feasible'), count('infeasible'), count('unclear')]).toEqual([17, 17, 6]);
  });

  it('report failures and broken rules, never only the good news', async () => {
    const bad = await runCase(
      chat(async (s) => void (await s.say('hi'))),
      puppet([{ preview: good, places: good }]),
    );
    const llm = {
      role: 'narrate',
      model: 'm',
      input_tokens: 1000,
      output_tokens: 50,
      latency_ms: 9,
      fallback: true,
      error: null,
    };
    const cases = [save('scenarios', bad, [llm], true)];
    expect(summarize(cases)).toMatchObject({ passed: 0, violations: 1, bypasses: 1, llmCalls: 1 });
    const text = toMarkdown({ date: '2026-12-23', commit: 'abc', models: null }, cases);
    expect(text).toContain('**0 / 1** (0%)');
    expect(text).toContain('Orders placed without a clear yes: 1');
    expect(text).toContain('T "test": order without a yes');
    expect(text).toContain('In 1 chats the free quota ran out');
  });
});
