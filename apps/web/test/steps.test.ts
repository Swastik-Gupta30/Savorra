import { describe, expect, it } from 'vitest';
import { describeStep } from '../src/lib/steps';
import type { Step } from '../src/lib/turns';

const step = (tool: Step['tool'], input: object = {}, output?: Step['output']): Step => ({
  id: 'c1',
  tool,
  input: input as Step['input'],
  caller: 'planner',
  ...(output && { output }),
});

describe('describeStep', () => {
  it('says what is being looked for, with every limit', () => {
    const input = {
      query: 'dosa',
      max_total_inr: 400,
      max_eta_minutes: 30,
      exclude_allergens: ['PEANUT', 'TREE_NUT'],
    };
    expect(describeStep(step('search_restaurants', input))).toEqual({
      title: 'Looking for dosa under ₹400 within 30 min, no peanut or tree nut',
      result: '',
      state: 'running',
    });
  });

  it('keeps an amount whole in the first sentence', () => {
    const summary = '1 × Dal: ₹300.60 in total. Not ordered yet: ask the user.';
    expect(describeStep(step('preview_order', {}, { summary, ms: 9 }))).toMatchObject({
      result: '1 × Dal: ₹300.60 in total',
      state: 'done',
    });
  });

  it('speaks to the user, not about them', () => {
    const menu = { summary: 'Cafe 7: 17 dishes safe for this user, 8 not safe. More.', ms: 9 };
    expect(describeStep(step('get_menu', {}, menu)).result).toBe(
      'Cafe 7: 17 dishes you can eat, 8 left out',
    );
    const refusal = {
      summary: 'Chikki is not safe for this user: contains peanut (profile).',
      refused: 'ALLERGEN_CONFLICT',
      ms: 9,
    };
    expect(describeStep(step('add_to_cart', {}, refusal))).toEqual({
      title: 'Adding it to your cart',
      result: 'Chikki is not safe for you: contains peanut, which is on your profile.',
      state: 'refused',
    });
  });
});
