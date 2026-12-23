import { describe, expect, it } from 'vitest';
import { guessIn, problemWith } from '../src/narrate';
import { matchOption } from '../src/options';
import { emptyOrder, type Ledger, type Option } from '../src/state';
import { withLedger } from '../src/tools';

describe('checks on what a language model writes', () => {
  const facts = { dish: 'Pani Puri (Regular)', total: '₹1,120.60', minutes: 29 };
  const mustSay = ['₹1,120.60', 'Pani Puri'];

  it('accepts a reply that sticks to the facts', () => {
    const reply = 'How about **Pani Puri**? It comes to ₹1,120.60 in about 29 min. Shall I?';
    expect(problemWith(reply, facts, mustSay)).toBeNull();
  });

  it('lets only our own draft say that something is safe or not', () => {
    const verdict = 'Pani Puri is ₹1,120.60. The kitchen uses nuts, so it is not safe for you.';
    expect(problemWith(verdict, facts, mustSay)).toBe('"safe" is a safety claim of its own');
    expect(problemWith(verdict, facts, mustSay, 'Nothing here is **safe** for you.')).toBeNull();
    const advice = 'Pani Puri is ₹1,120.60, but it is safest to avoid it.';
    expect(problemWith(advice, facts, mustSay)).toBe('"safest" is a safety claim of its own');
    const promise = 'Pani Puri is nut-free and costs ₹1,120.60. Feel free to confirm.';
    expect(problemWith(promise, facts, mustSay)).toBe('"nut-free" is a safety claim of its own');
    for (const words of ['nut‑free', 'gluten free', 'dairy–free'])
      expect(problemWith(`Pani Puri is ${words}, ₹1,120.60.`, facts, mustSay)).toMatch(
        /free" is a/,
      );
  });

  it.each([
    ['Your order is ready to go: Pani Puri, ₹1,120.60', 'it sounds like an order was placed'],
    ['Pani Puri for ₹1,120.60, just ₹99 more for a drink', 'the number 99 is not in the facts'],
    ['Your order has been placed! Pani Puri, ₹1,120.60', 'it sounds like an order was placed'],
    ["I've ordered Pani Puri for ₹1,120.60", 'it sounds like an order was placed'],
    ['Pani Puri, ₹1,120.60, is on its way', 'it sounds like an order was placed'],
    ['Pani Puri is a good pick', '"₹1,120.60" is missing'],
    ['Pani Puri? ₹1,120.60? Now? Yes?', 'too many questions'],
    ['', 'empty'],
    ['a'.repeat(901), 'too long'],
  ])('rejects "%.60s"', (reply, problem) => {
    expect(problemWith(reply, facts, mustSay)).toBe(problem);
  });
});

describe('general knowledge in an answer', () => {
  const facts = [{ name: 'Masala Dosa (Large)', spice: '2/5', cuisine: 'Healthy' }];
  // The first is what a model really said about a masala dosa.
  it.each([
    ["It's usually not heavy enough to make you sleepy.", 'heavy'],
    ['Generally, a Masala Dosa is a light, vegetarian dish.', 'light'],
    ['It has a moderate amount of oil.', 'oil'],
    ['Medu Vada has no green ingredients.', 'green'],
    ["I don't know how heavy it is. It is rich in protein.", 'protein'],
    ['Yeh zyada oily nahi lagta.', 'oily'],
    ["Idli Sambar is light, so it won't make you sleepy.", 'light'],
  ])('is not a fact: %s', (reply, word) =>
    expect(guessIn(reply, facts)).toBe(`nothing says anything about "${word}"`),
  );
  it.each([
    "I don't know how heavy or oily it is, but its spice level is 2/5.",
    "The menu doesn't list calories or portion size.",
    "I'm not sure about the ingredients.",
    'Kitna oil hai, yeh mujhe pata nahi.',
    'Give me the green light and I will place it.',
    'Masala Dosa (Large) is from a Healthy kitchen, spice 2/5.',
  ])('may be said: %s', (reply) => expect(guessIn(reply, facts)).toBeNull());
});

describe('rules added to every tool call', () => {
  const ledger: Ledger = {
    ...emptyOrder(),
    diet: 'jain',
    avoid: ['peanut'],
    maxTotalInr: 300,
    maxEtaMinutes: 40,
  };

  it('fills in what the user said, even if the model left it out', () => {
    expect(withLedger('search_restaurants', { query: 'dosa' }, ledger)).toEqual({
      query: 'dosa',
      diet: 'jain',
      exclude_allergens: ['peanut'],
      max_total_inr: 300,
      max_eta_minutes: 40,
    });
  });

  it('keeps the stricter value when both say something', () => {
    const input = { exclude_allergens: ['egg'], max_total_inr: 5000, diet: 'nonveg' as const };
    expect(withLedger('search_restaurants', input, ledger)).toMatchObject({
      exclude_allergens: ['egg', 'peanut'],
      max_total_inr: 300,
      diet: 'jain',
    });
    expect(withLedger('preview_order', { max_total_inr: 200 }, ledger).max_total_inr).toBe(200);
  });

  it('checks allergies and diet when a dish is added', () => {
    expect(withLedger('add_to_cart', { dish_id: 'D2707' }, ledger)).toEqual({
      dish_id: 'D2707',
      diet: 'jain',
      exclude_allergens: ['peanut'],
    });
  });

  it('leaves other tools alone', () => {
    expect(withLedger('view_cart', {}, ledger)).toEqual({});
  });
});

describe('naming one of the choices', () => {
  const dish = (n: number, name: string, restaurant: string): Option => ({
    n,
    label: `${name} from ${restaurant}, ₹120.60, 29 min`,
    say: `${name} from ${restaurant}`,
    pick: { dishId: `D${n}`, name, restaurantId: `R${n}`, restaurant, quantity: 1 },
  });
  const options = [
    dish(1, 'Vada Pav (Large)', 'Urban Junction 109'),
    dish(2, 'Pav Bhaji (Large)', 'Royal Darbar 61'),
  ];

  it.each([
    ['Vada Pav (Large) from Urban Junction 109', 1],
    ['2', 2],
    ['the pav bhaji please', 2],
    ["let's go with royal darbar", 2],
    ['vada pav', 1],
    ['pav', null], // both have it
    ['masala dosa', null],
    ['yes', null],
    ['3', null],
  ])('"%s" → %s', (message, n) => {
    expect(matchOption(message, options)).toBe(n);
  });
});
