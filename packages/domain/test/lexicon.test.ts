import { describe, expect, it } from 'vitest';
import { ALLERGEN_TERMS, parseAllergens } from '../src/index';
import { parseRequest, type ParsedRequest } from '../src/lexicon/index';

const EMPTY = parseRequest('');

/** Asserts the listed fields, that every other field is empty, and that every word was understood. */
function understands(message: string, expected: Partial<ParsedRequest>) {
  expect(parseRequest(message)).toEqual({ ...EMPTY, ...expected });
}

type Case = [message: string, expected: Partial<ParsedRequest>];
const dish = (query: string, quantity: number | null = null) => ({ dishes: [{ query, quantity }] });

describe('the sample intents', () => {
  it.each<Case>([
    [
      'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian',
      { spiceMin: 3, maxTotalInr: 300, maxEtaMinutes: 30, allergens: ['peanut'], diet: 'veg' },
    ],
    [
      'get me a light jain lunch',
      { tags: ['light'], diet: 'jain', courses: ['main', 'breakfast'] },
    ],
    ['I want prawn curry', dish('prawn curry')],
    ['order 10 paneer biryanis for the office', dish('paneer biryani', 10)],
    [
      'order from Spice House 7, whatever they recommend',
      { restaurantName: 'spice house 7', delegation: true },
    ],
    [
      'a vegetarian dinner without dairy under 350',
      { diet: 'veg', courses: ['main', 'breakfast'], allergens: ['dairy'], maxTotalInr: 350 },
    ],
    ['chicken biryani for two', { ...dish('chicken biryani'), partySize: 2 }],
    ['jain food, gluten free', { diet: 'jain', allergens: ['gluten'] }],
    ['chinese food, I am allergic to soy', { cuisines: ['Chinese'], allergens: ['soy'] }],
    ['make it two', { edits: [{ op: 'set_quantity', quantity: 2 }] }],
    ['egg fried rice please', dish('egg fried rice')],
    ['a dessert under 150', { courses: ['dessert'], maxTotalInr: 150 }],
  ])('%s', understands);

  it('admits it does not understand "something nice"', () => {
    expect(parseRequest('something nice').uncovered).toEqual(['nice']);
  });
});

describe('budget', () => {
  it.each<[string, number]>([
    ['below ₹300', 300],
    ['less than rs. 250', 250],
    ['within 400 rupees', 400],
    ['max 1,500', 1500],
    ['upto 200rs', 200],
    ['my budget is ₹500', 500],
    ['budget: 450', 450],
    ['under 2.5k', 2500],
    ['at most 300/-', 300],
    ['300 ke andar', 300],
    ['300 rupaye tak', 300],
    ['₹250 se kam', 250],
    ['under 500, max 400', 400],
    ["can't spend more than 300", 300],
    ['200 se upar nahi', 200],
  ])('%s', (message, maxTotalInr) => understands(message, { maxTotalInr }));

  it('never takes "from me" for a restaurant', () =>
    understands('pani puri from me', dish('pani puri')));
});

describe('time', () => {
  it.each<[string, number]>([
    ['within 30 minutes', 30],
    ['in 45 mins', 45],
    ['under 25min', 25],
    ['30 min mein', 30],
    ['40 minutes tak', 40],
    ['in half an hour', 30],
    ['aadhe ghante mein', 30],
    ['within an hour', 60],
  ])('%s', (message, maxEtaMinutes) => understands(message, { maxEtaMinutes }));

  it('treats "quick" as a preference', () => understands('something quick', { quick: true }));
});

describe('allergens', () => {
  it.each<[string, ParsedRequest['allergens']]>([
    ['no nuts', ['peanut', 'tree_nut']],
    ['without any milk', ['dairy']],
    ['nut-free', ['peanut', 'tree_nut']],
    ["I can't have eggs", ['egg']],
    ["i don't eat fish", ['fish']],
    ['I am allergic to shellfish, eggs and soy', ['soy', 'egg', 'shellfish']],
    ['i have a peanut allergy', ['peanut']],
    ['no dairy, no gluten', ['dairy', 'gluten']],
    ['no dairy or gluten', ['dairy', 'gluten']],
    ['moongphali se allergy hai', ['peanut']],
    ['bina doodh ke', ['dairy']],
    ['anda nahi chahiye', ['egg']],
    ['no tree nuts', ['tree_nut']],
    ['moongfali se allergy hai', ['peanut']],
    ["I can't do gluten", ['gluten']],
    ["he doesn't eat eggs", ['egg']],
    ['keep prawns and crab away from me', ['shellfish']],
  ])('%s', (message, allergens) => understands(message, { allergens }));

  it('separates an allergen from the dish that follows', () => {
    understands('no peanuts, paneer biryani', { allergens: ['peanut'], ...dish('paneer biryani') });
    understands('egg free fried rice', { allergens: ['egg'], ...dish('fried rice') });
    understands('butter chicken without nuts', {
      allergens: ['peanut', 'tree_nut'],
      ...dish('butter chicken'),
    });
  });
});

describe('diet', () => {
  it.each<[string, Partial<ParsedRequest>]>([
    ['pure veg food', { diet: 'veg' }],
    ['veg', { diet: 'veg' }],
    ["I'm an eggetarian", { diet: 'eggetarian' }],
    ['main jain hoon', { diet: 'jain' }],
    ['no meat', { diet: 'eggetarian' }],
    ['non-veg', { diet: 'nonveg' }],
    ['vegan', { diet: 'veg', allergens: ['dairy', 'egg'] }],
    ['vegetarian, jain', { diet: 'jain' }],
  ])('%s', understands);

  it('keeps "veg" as part of a dish name', () =>
    understands('veg hakka noodles', dish('veg hakka noodles')));
});

describe('spice', () => {
  it.each<Case>([
    ['very spicy', { spiceMin: 4 }],
    ['bahut teekha', { spiceMin: 4 }],
    ['kuch teekha chahiye', { spiceMin: 3 }],
    ['not too spicy', { spiceMax: 1 }],
    ['mild', { spiceMax: 1 }],
    ['kam teekha', { spiceMax: 1 }],
    ['make it less spicy', { spiceRelative: 'less' }],
    ['something spicier', { spiceRelative: 'more' }],
  ])('%s', understands);
});

describe('dishes and people', () => {
  it.each<Case>([
    [
      '2 butter chicken and one jeera rice',
      {
        dishes: [
          { query: 'butter chicken', quantity: 2 },
          { query: 'jeera rice', quantity: 1 },
        ],
      },
    ],
    ['two plates of briyani', dish('biryani', 2)],
    ['a couple of masala dosas', dish('masala dosas', 2)],
    ['chocolate brownies', dish('chocolate brownies')],
    ['a large pav bhaji', dish('large pav bhaji')],
    ['south indian breakfast', { cuisines: ['South Indian'], courses: ['breakfast'] }],
    ['some chaat', { courses: ['snack'] }],
    ['kuch meetha', { courses: ['dessert'] }],
    ['healthy food for 4 people', { tags: ['healthy'], partySize: 4 }],
    ['do log ke liye khana', { partySize: 2 }],
    [
      'butter chicken from Tadka Point 84',
      { ...dish('butter chicken'), restaurantName: 'tadka point 84' },
    ],
    ['order from Masala Kitchen', { restaurantName: 'masala kitchen' }],
    ['surprise me', { delegation: true }],
    ['kuch bhi', { delegation: true }],
  ])('%s', understands);
});

describe('cart edits and commands', () => {
  it.each<Case>([
    ['make that 3', { edits: [{ op: 'set_quantity', quantity: 3 }] }],
    ['do kar do', { edits: [{ op: 'set_quantity', quantity: 2 }] }],
    ['one more', { edits: [{ op: 'increment', quantity: 1 }] }],
    ['ek aur', { edits: [{ op: 'increment', quantity: 1 }] }],
    ['2 of them', { edits: [{ op: 'set_quantity', quantity: 2 }] }],
    ['another idli', { edits: [{ op: 'increment', quantity: 1, target: 'idli' }] }],
    ['add 2 more idli', { edits: [{ op: 'increment', quantity: 2, target: 'idli' }] }],
    ['swap the paneer', { edits: [{ op: 'swap', target: 'paneer' }] }],
    ['remove the dessert', { edits: [{ op: 'remove', target: 'dessert' }] }],
    ['remove the jeera rice', { edits: [{ op: 'remove', target: 'jeera rice' }] }],
    ['jeera rice hata do', { edits: [{ op: 'remove', target: 'jeera rice' }] }],
    ['add 2 gulab jamun', { edits: [{ op: 'add', target: 'gulab jamun', quantity: 2 }] }],
    ['also a masala dosa', { edits: [{ op: 'add', target: 'masala dosa', quantity: 1 }] }],
    [
      'swap the paneer for something less spicy',
      { edits: [{ op: 'swap', target: 'paneer' }], spiceRelative: 'less' },
    ],
    [
      'replace it with butter chicken',
      { edits: [{ op: 'swap', target: 'it' }], ...dish('butter chicken') },
    ],
    ['yes but make it two', { edits: [{ op: 'set_quantity', quantity: 2 }] }],
    ['the second one', { optionIndex: 2 }],
    ['option 3', { optionIndex: 3 }],
    ['the last one please', { optionIndex: -1 }],
    ['my usual', { command: 'usual' }],
    ['where is my order?', { command: 'track' }],
    ['cancel my order', { command: 'cancel_order' }],
    ['cancel karo', { command: 'cancel_order' }],
    ['do gulab jamun', dish('gulab jamun', 2)],
    ['can you do gulab jamun', dish('gulab jamun')],
  ])('%s', understands);
});

describe('yes and no', () => {
  it.each([
    'yes',
    'Yes please!',
    'ok, place it',
    'haan ji',
    'haan bhai',
    'theek hai, kar do',
    'go ahead',
    'sure thanks',
  ])('confirms: %s', (m) => expect(parseRequest(m).reply).toBe('confirm'));
  it.each(['no', 'nope, stop', 'wait', 'nahi', 'mat karo', 'cancel that', 'no thanks'])(
    'rejects: %s',
    (m) => expect(parseRequest(m).reply).toBe('reject'),
  );
  it.each([
    'yes?',
    'haha',
    'yes but no nuts',
    'yes, under 300',
    'yes if it is free',
    'ok no',
    'please',
    'yes to a different address',
    'is it ok',
    'yesterday',
  ])('is not an answer: %s', (m) => expect(parseRequest(m).reply).toBeNull());
});

describe('never hides what it did not understand', () => {
  it.each<[string, string[]]>([
    ["my kid can't have nuts", ['kid']],
    ['allergic to peanuts, also eggs are bad', ['eggs', 'bad']],
    ['I am not allergic to nuts', ['not', 'allergic', 'nuts']],
    ['no egg fried rice', ['no']],
    ['no mushrooms', ['no', 'mushrooms']],
    ['anything except chinese', ['except']],
    ['I am not vegetarian', ['not', 'vegetarian']],
    ['peanut intolerance', ['peanut', 'intolerance']],
    ['peanuts make me sick', ['peanuts', 'sick']],
    ['biryani for 300', ['300']],
    ['something oily', ['oily']],
    ['no nut allergy', ['no', 'nut', 'allergy']],
    ['मुझे खाना चाहिए', ['मुझे', 'खाना', 'चाहिए']],
    ['a special', ['special']],
    ['constructor', ['constructor']],
  ])('%s', (message, uncovered) => expect(parseRequest(message).uncovered).toEqual(uncovered));

  it('still records allergens it did recognize', () => {
    expect(parseRequest("my kid can't have nuts").allergens).toEqual(['peanut', 'tree_nut']);
  });

  // Whatever the wording, an allergen is either recorded or flagged as not understood.
  it.each([
    (x: string) => `no ${x}`,
    (x: string) => `allergic to soy, also ${x}`,
    (x: string) => `allergic to soy and also ${x}`,
    (x: string) => `I have an allergy: ${x}`,
    (x: string) => `soy allergy. add ${x} to that`,
    (x: string) => `my daughter reacts badly to ${x}`,
    (x: string) => `please avoid ${x} biryani`,
    (x: string) => `${x} intolerance`,
    (x: string) => `without soy, 2 ${x}`,
    (x: string) => `${x} makes me ill`,
  ])('allergen wording %#', (phrase) => {
    for (const term of ALLERGEN_TERMS) {
      const { allergens } = parseAllergens([term]);
      const parsed = parseRequest(phrase(term));
      const recorded = allergens.every((a) => parsed.allergens.includes(a));
      expect(recorded || parsed.uncovered.length > 0, phrase(term)).toBe(true);
    }
  });

  // Found by a manual review: foods listed after an allergen were read as wishes.
  it.each([
    'allergic to nuts and chicken',
    'allergic to nuts, chicken',
    'no egg or chicken',
    'no egg, chicken or mutton',
    'without dairy and chicken',
    'anda, chicken nahi, no egg or chicken',
  ])('does not read "chicken" as a wish in: %s', (message) => {
    const { dishes, uncovered } = parseRequest(message);
    expect(dishes.map((d) => d.query)).not.toContain('chicken');
    expect(uncovered).toContain('chicken');
  });

  it('does not read a list of full dish names as a wish', () => {
    const parsed = parseRequest('no egg, chicken biryani or mutton biryani');
    expect(parsed.dishes).toEqual([]);
    expect(parsed.uncovered).toEqual(expect.arrayContaining(['chicken', 'mutton', 'biryani']));
  });

  it.each([
    ['no peanuts, chicken biryani for two', 'chicken biryani'],
    ['no egg or chicken, paneer biryani please', 'paneer biryani'],
    ['no dairy and a chicken biryani', 'chicken biryani'],
    ['no peanuts, paneer biryani', 'paneer biryani'],
    ['peanut allergy, paneer biryani', 'paneer biryani'],
  ])('still sees the wish in: %s', (message, dish) => {
    expect(parseRequest(message).dishes.map((d) => d.query)).toEqual([dish]);
  });

  it.each([
    ['anything but paneer', ['but']],
    ['spicy but not oily', ['but', 'not', 'oily']],
    ['paneer biryani 🚫🥜', ['🚫', '🥜']],
    ['👍', ['👍']],
    ['👎', ['👎']],
    ['biryani for 50 rupees', ['50']],
    ['dosa for 30 minutes', ['30']],
  ])('flags what it cannot explain in: %s', (message, uncovered) => {
    const parsed = parseRequest(message);
    expect(parsed.uncovered).toEqual(uncovered);
    expect(parsed.partySize).toBeNull();
    expect(parsed.reply).toBeNull();
  });

  it('ignores friendly emoji', () => {
    expect(parseRequest('yes 👍🏽').reply).toBe('confirm');
    expect(parseRequest('paneer biryani 😋').uncovered).toEqual([]);
  });

  it('understands Indian digit grouping', () => {
    expect(parseRequest('under ₹1,00,000').maxTotalInr).toBe(100_000);
    expect(parseRequest('under 1,200').maxTotalInr).toBe(1200);
  });

  it('treats "yes but make it two" as an edit', () => {
    expect(parseRequest('yes but make it two')).toMatchObject({
      reply: null,
      edits: [{ op: 'set_quantity', quantity: 2 }],
      uncovered: [],
    });
  });

  it('stays fast on hostile input', () => {
    const started = Date.now();
    for (const text of [
      'ha '.repeat(2000),
      'no nuts, '.repeat(500),
      'butter '.repeat(1500),
      'from a '.repeat(800),
    ])
      parseRequest(text);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
