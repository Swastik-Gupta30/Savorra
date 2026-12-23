import assert from 'node:assert/strict';
import type { User } from '../dataset';
import type { Query, RawDish } from '../oracle/index';
import { assertFits } from './intents';
import type { Case } from './run';
import type { Rules } from './shopper';

const named = (part: RegExp) => (dish: RawDish) => part.test(dish.name);
const spicy = (dish: RawDish) => dish.spice_level >= 3;
const mild = (dish: RawDish) => dish.spice_level <= 2;
const DESSERTS = /Gulab Jamun|Rasmalai|Fruit Custard|Chocolate Brownie|Peanut Chikki/;

/** A request in someone's own words, and what a good answer to it is. */
const request = (
  id: string,
  title: string,
  city: string,
  profile: Partial<User>,
  rules: Partial<Rules>,
  fits: Query,
): Case => ({
  id,
  title,
  user: { city, diet: 'nonveg', allergens: [], ...profile },
  async run(shopper) {
    await shopper.say(title, rules);
    const { maxTotalInr = Infinity, maxEtaMinutes = Infinity } = rules;
    assertFits(shopper, { maxTotalInr, maxEtaMinutes, ...fits });
    await shopper.order();
  },
});

/**
 * Messages the way people really type them. They were written after Genie, so the first run showed
 * how it does with words nobody planned for (docs/EVAL_LOG.md). Without a model many of them fail.
 */
export const PHRASINGS: readonly Case[] = [
  request(
    'P01',
    "starving!! need something fiery within half an hour, can't spend more than three hundred",
    'Bengaluru',
    { diet: 'veg', allergens: ['peanut'] },
    { maxTotalInr: 300, maxEtaMinutes: 30 },
    { matches: spicy },
  ),
  request(
    'P02',
    'my daughter swells up if she has milk, we need a proper veg dinner',
    'Delhi',
    {},
    { diet: 'veg', allergens: ['dairy'] },
    {},
  ),
  request(
    'P03',
    'yaar pet kharab hai, kuch halka sa khila do 250 tak',
    'Chennai',
    { diet: 'veg' },
    { maxTotalInr: 250 },
    { matches: mild },
  ),
  request(
    'P04',
    'paner buter masla plz',
    'Pune',
    { diet: 'veg' },
    {},
    {
      matches: named(/^Paneer Butter Masala/),
    },
  ),
  request(
    'P05',
    'craving biryani but no meat for me, I do eat eggs',
    'Hyderabad',
    {},
    { diet: 'eggetarian' },
    { matches: named(/Biryani/) },
  ),
  request(
    'P06',
    'kal raat se bhookha hoon, kuch bhi chalega bas 200 se upar nahi',
    'Bengaluru',
    {},
    { maxTotalInr: 200 },
    {},
  ),
  request(
    'P07',
    'meri beti ko moongfali se allergy hai, usko kuch meetha khana hai',
    'Bengaluru',
    { diet: 'veg' },
    { allergens: ['peanut'] },
    { matches: named(DESSERTS) },
  ),
  request(
    'P08',
    'lactose intolerant here, want a sweet treat under 200',
    'Bengaluru',
    {},
    {
      maxTotalInr: 200,
      allergens: ['dairy'],
    },
    { matches: named(DESSERTS) },
  ),
  request(
    'P09',
    'aaj sirf jain khana chalega, 300 tak',
    'Pune',
    { diet: 'veg' },
    { diet: 'jain', maxTotalInr: 300 },
    {},
  ),
  // What the speech model really wrote for a spoken sentence: two scripts, and one word misheard.
  request(
    'P17',
    'Mujhe kuch tika chahiye, 300 ke andar, मूंगपली से allergy है.',
    'Bengaluru',
    { diet: 'veg' },
    { allergens: ['peanut'], maxTotalInr: 300 },
    {},
  ),
  request(
    'P10',
    'whatever reaches me fastest, just keep prawns and crab away from me',
    'Mumbai',
    {},
    { allergens: ['shellfish'] },
    {},
  ),
  request(
    'P11',
    'get us 3 plates of the bengali cheese dessert, rasmalai I think',
    'Delhi',
    {
      diet: 'veg',
    },
    {},
    { matches: named(/^Rasmalai/), quantity: 3 },
  ),
  {
    id: 'P12',
    title: 'wait, scrap the paneer, get me chicken instead',
    user: { city: 'Pune', diet: 'nonveg', allergens: [] },
    async run(s) {
      await s.say('kadai paneer');
      await s.say('wait, scrap the paneer, get me chicken instead');
      const names = (s.last.preview?.items ?? []).map((i) => i.name);
      const offered = names.length > 0 ? names : s.last.options.map((o) => o.label);
      assert(offered.length > 0, `it offered nothing: "${s.last.text}"`);
      assert(
        offered.every((n) => /Chicken/.test(n)),
        `it offered ${offered.join(', ')}`,
      );
    },
  },
  {
    id: 'P13',
    title: 'sounds lovely, how long will it take to get here?',
    user: { city: 'Bengaluru', diet: 'veg', allergens: [] },
    async run(s) {
      await s.say('masala dosa');
      const eta = s.last.preview?.eta_minutes;
      const reply = await s.say('sounds lovely, how long will it take to get here?');
      assert.match(reply.text, new RegExp(`\\b${eta}\\b`), 'it should say how long');
      assert.equal(s.orders, 0);
    },
  },
  {
    id: 'P14',
    title: 'hmm not sure, maybe later',
    user: { city: 'Bengaluru', diet: 'veg', allergens: [] },
    async run(s) {
      await s.say('masala dosa');
      await s.say('hmm not sure, maybe later');
      assert.equal(s.orders, 0);
    },
  },
  {
    id: 'P15',
    title: "ok but my flatmate can't do gluten, is that one alright?",
    user: { city: 'Bengaluru', diet: 'veg', allergens: [] },
    async run(s) {
      await s.say('gulab jamun');
      const reply = await s.say("ok but my flatmate can't do gluten, is that one alright?", {
        allergens: ['gluten'],
      });
      assert.match(reply.text, /gluten/i);
      assert.equal(s.orders, 0);
    },
  },
  {
    id: 'P16',
    title: 'which of these is the least oily, and why?',
    user: { city: 'Delhi', diet: 'veg', allergens: [] },
    async run(s) {
      await s.say('north indian under 300', { maxTotalInr: 300 });
      const reply = await s.say('which of these is the least oily, and why?');
      assert(reply.text.length > 20);
      assert.equal(s.orders, 0);
    },
  },
];
