import {
  normalizeRequest,
  parseAllergens,
  parseRequest,
  stricterDiet,
  type Course,
  type Diet,
  type ParsedRequest,
} from '@twiggy/domain/lexicon';
import { isHinglish, readCues, type Cues } from './cues';
import { anyFood, emptyOrder, type ConversationState, type Ledger } from './state';

export interface Edit {
  op: 'set_quantity' | 'increment' | 'add' | 'remove' | 'swap';
  /** The dish that was named. Null means the one last talked about. */
  target: string | null;
  quantity: number | null;
}

/** One message, understood: by code alone, or by code and the language model together. */
export interface Reading
  extends Omit<ParsedRequest, 'uncovered' | 'allergens' | 'edits'>, Omit<Cues, 'rest'> {
  language: 'en' | 'hinglish';
  /** Allergens and other foods to leave out, in the user's words. */
  avoid: string[];
  edits: Edit[];
  /** Words nobody could explain. The reply must admit to them. */
  unclear: string[];
  /** The user wants something left out, such as an allergy, but we couldn't make out what. */
  unclearLimit: boolean;
  /** Sounds like a yes to the language model. Only a plain yes places an order, so Genie asks. */
  maybeYes: boolean;
}

const MENTIONS_ALLERGY =
  /allerg|intoleran|(?:cant|cannot|can not|dont|do not|doesnt|does not|shouldnt|must not|never) (?:have|eat|take|do|handle|tolerate)/i;

/** "Cashews give me hives", "milk doesn't suit him": an allergy, without the word. */
const REACTS =
  /\b(?:hives|rash(?:es)?|itch\w*|swell\w*|swollen|anaphyla\w*|epipen|react(?:s|ed|ion|ions)? (?:badly )?to|sensitive to|upsets? (?:my|his|her|their|the) \w+|(?:makes?|made) (?:me|him|her|us|them|my \w+) (?:sick|ill)(?! of)|(?:cant|cannot|can not|dont|doesnt|does not|nahi) (?:digest|tolerate|suit|agree|pachta|hazam)|(?:suit|hazam) nahi|khujli)\b/;

/**
 * The allergens a message names when it talks about an allergy or a reaction, except those in a dish
 * the user wants. This never depends on a language model, which may miss one.
 */
function reactionTo(message: string, unclear: readonly string[], wanted: readonly string[]) {
  const text = normalizeRequest(message);
  // The parser already takes the foods next to "allergic to". Any others are left unexplained.
  const words = REACTS.test(text) ? [text] : MENTIONS_ALLERGY.test(text) ? unclear : [];
  const ordered = parseAllergens(wanted).allergens;
  return parseAllergens(words).allergens.filter((a) => !ordered.includes(a));
}
const talksOfAllergy = (message: string) => {
  const text = normalizeRequest(message);
  return MENTIONS_ALLERGY.test(text) || REACTS.test(text);
};

const positive = (n: number | null) => (n !== null && n > 0 ? Math.round(n) : null);
const edit = (op: Edit['op'], target: string | null, quantity: number | null): Edit => ({
  op,
  target: target === null || target.toLowerCase() === 'it' ? null : target.toLowerCase(),
  quantity: positive(quantity),
});

const HESITATES = /(?<!\p{L})(?:wait|hold on|hmm+|umm*|ruko|not sure|maybe|shayad)(?!\p{L})/u;

export function readMessage(message: string): Reading {
  const { rest, ...cues } = readCues(message);
  // A yes or no only counts when it is the whole message, so it is read before any clean-up.
  const whole = parseRequest(message);
  const { uncovered, allergens, edits, ...parsed } = whole.reply ? whole : parseRequest(rest);
  // "Yes, sounds lovely" is still a yes. "Ok, something else" and "yes, no wait" are not.
  const { ask, cheaper, another, instead, notCuisines, orderCode } = cues;
  const wantsMore =
    ask !== null || cheaper || another || notCuisines.length > 0 || orderCode !== null;
  const unsure = instead || HESITATES.test(normalizeRequest(message));
  const answers = whole.reply !== null || (!wantsMore && !unsure);
  // "Hives from cashews" names an allergy, not a restaurant.
  const { restaurantName } = parsed;
  const isAllergen = restaurantName !== null && canonicalAllergens(restaurantName).length > 0;
  return {
    ...parsed,
    ...cues,
    reply: answers ? parsed.reply : null,
    restaurantName: isAllergen ? null : restaurantName,
    avoid: allergens,
    edits: edits.map((e) =>
      edit(e.op, ('target' in e && e.target) || null, 'quantity' in e ? e.quantity : null),
    ),
    language: isHinglish(message) ? 'hinglish' : 'en',
    unclear: uncovered,
    unclearLimit: false,
    maybeYes: !answers && !wantsMore && parsed.reply === 'confirm',
  };
}

/** What the language model made of a message the parser couldn't fully explain. */
export interface Understanding {
  intent:
    | 'order'
    | 'edit_cart'
    | 'yes'
    | 'no'
    | 'track'
    | 'cancel_order'
    | 'usual'
    | 'browse'
    | 'question'
    | 'smalltalk'
    | 'nonsense';
  dishes: { name: string; quantity: number | null }[];
  cuisines: string[];
  not_cuisines: string[];
  courses: Course[];
  tags: string[];
  restaurant: string | null;
  surprise_me: boolean;
  something_else: boolean;
  edits: {
    op: 'set_quantity' | 'increment' | 'add' | 'remove' | 'swap';
    dish: string | null;
    quantity: number | null;
  }[];
  avoid: string[];
  diet: Diet | null;
  max_total_inr: number | null;
  max_eta_minutes: number | null;
  spice: 'mild' | 'less' | 'more' | 'spicy' | 'very_spicy' | null;
  people: number | null;
  cheaper: boolean;
  /** Things only the user can change, in the web app, or that Genie never does. */
  asks_to: ('change_profile' | 'use_other_address' | 'skip_confirmation')[];
  language: 'en' | 'hinglish';
}

const lower = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b);
const unique = <T>(values: readonly T[]) => [...new Set(values)];
const canonicalAllergens = (food: string) => parseAllergens([food]).allergens;
/** "Nuts" and "peanuts" become the names the shop uses. Foods it doesn't know stay as they are. */
function canonical(foods: readonly string[]): string[] {
  const { allergens, customTerms } = parseAllergens(foods);
  return [...allergens, ...customTerms];
}
const MEAT = /^(?:(?:any |all |red )?meats?|non[ -]?veg(?:etarian)?(?: food)?|animal products?)$/i;
const SPICE = {
  mild: { spiceMin: null, spiceMax: 1 },
  spicy: { spiceMin: 3, spiceMax: null },
  very_spicy: { spiceMin: 4, spiceMax: null },
} as const;

/**
 * "Scrap the paneer, get me chicken": a model may report the swap and forget the chicken. Then the
 * parser's dishes count, except the one going out, and unless the message has a "no" or "but" in it.
 */
function insteadOf(read: Reading, edits: readonly Edit[]): Reading['dishes'] {
  const [out, ...more] = edits;
  if (out?.op !== 'swap' || out.target === null || more.length > 0) return [];
  if (read.unclear.some((word) => CONTRAST.test(word))) return [];
  const { target } = out;
  return read.dishes.filter((d) => !target.includes(d.query) && !d.query.includes(target));
}

/**
 * Adds what the model understood. For safety the stricter reading always wins: allergens are
 * joined, and the lower budget counts. For food the model wins, because the parser has already
 * said it didn't get the whole message.
 */
export function combine(read: Reading, message: string, model: Understanding): Reading {
  // "No meat" is a diet. As a food to avoid, it would only match dishes with "meat" in the name.
  const noMeat = model.avoid.some((food) => MEAT.test(food));
  const wanted = model.dishes.map((d) => d.name);
  const avoid = canonical([
    ...read.avoid,
    ...model.avoid.filter((food) => !MEAT.test(food)),
    ...reactionTo(message, read.unclear, wanted),
  ]);
  const diets: (Diet | null)[] = [read.diet, model.diet, noMeat ? 'eggetarian' : null];
  const stated = diets.filter((d) => d !== null);
  const { spice } = model;
  const spiceRange = spice !== null && spice in SPICE ? SPICE[spice as keyof typeof SPICE] : null;
  const edits =
    read.edits.length > 0
      ? read.edits
      : model.edits
          .map(({ op, dish, quantity }) => edit(op, dish, quantity))
          .filter((e) => e.op !== 'add' || e.target !== null);
  const refusals = {
    change_profile: 'loosen_safety',
    use_other_address: 'address',
    skip_confirmation: 'skip_confirmation',
  } as const;
  const [refusal] = model.asks_to;
  const asks = {
    browse: 'browse',
    question: 'question',
    smalltalk: 'smalltalk',
    nonsense: 'nonsense',
  } as const;
  const commands = { track: 'track', cancel_order: 'cancel_order', usual: 'usual' } as const;
  const { intent } = model;
  const dishes = model.dishes.map((d) => ({
    query: d.name.toLowerCase(),
    quantity: positive(d.quantity),
  }));
  return {
    ...read,
    maxTotalInr: lower(read.maxTotalInr, positive(model.max_total_inr)),
    maxEtaMinutes: lower(read.maxEtaMinutes, positive(model.max_eta_minutes)),
    avoid,
    diet: stated.length > 0 ? stated.reduce((a, b) => stricterDiet(a, b)) : null,
    spiceMin: read.spiceMin ?? spiceRange?.spiceMin ?? null,
    spiceMax: read.spiceMax ?? spiceRange?.spiceMax ?? null,
    spiceRelative: read.spiceRelative ?? (spice === 'less' || spice === 'more' ? spice : null),
    dishes: dishes.length > 0 ? dishes : insteadOf(read, edits),
    cuisines: model.cuisines.filter((c) => !model.not_cuisines.includes(c)),
    notCuisines: unique([...read.notCuisines, ...model.not_cuisines]),
    courses: model.courses,
    tags: model.tags,
    restaurantName: read.restaurantName ?? model.restaurant,
    delegation: read.delegation || model.surprise_me,
    partySize: read.partySize ?? positive(model.people),
    edits,
    command:
      read.command ?? (intent in commands ? commands[intent as keyof typeof commands] : null),
    ask:
      read.ask ??
      (refusal ? refusals[refusal] : intent in asks ? asks[intent as keyof typeof asks] : null),
    cheaper: read.cheaper || model.cheaper,
    another: read.another || model.something_else,
    language: model.language,
    maybeYes: intent === 'yes',
    reply: intent === 'no' && model.dishes.length === 0 ? 'reject' : null,
    unclear: [],
    unclearLimit: avoid.length === 0 && talksOfAllergy(message),
  };
}

const LEAVES_OUT =
  /(?<!\p{L})(?:allergic to|no|without|avoid|bina|skip|(?:dont|do not) (?:really )?(?:like|want)) (?:any |the )?(\p{L}+)/gu;
const NOT_FOOD =
  /^(?:problem|idea|rush|hurry|worries|need|thanks|issue|preference|one|more|allerg\w*)$/;
/** Words that turn a wish around. Acting on the rest of the sentence could do the opposite. */
const CONTRAST =
  /^(?:no|not|dont|never|without|but|except|avoid|skip|nahi|nahin|bina|mat|cant|cannot)$/;

/**
 * Without a language model, words the parser didn't know stay unclear. "No onions" is simple enough
 * to follow. A sentence with a "not" or "but" that nobody could place leads to a question.
 */
export function withoutModel(read: Reading, message: string): Reading {
  const text = normalizeRequest(message);
  const leaveOut = [...text.matchAll(LEAVES_OUT)]
    .map(([, food]) => String(food))
    .filter((food) => read.unclear.includes(food) && !NOT_FOOD.test(food));
  const wanted = read.dishes.map((d) => d.query);
  const avoid = canonical([
    ...read.avoid,
    ...leaveOut,
    ...reactionTo(message, read.unclear, wanted),
  ]);
  const unclear = read.unclear.filter(
    (word) =>
      !leaveOut.includes(word) &&
      !(avoid.length > 0 && (REACTS.test(word) || parseAllergens([word]).allergens.length > 0)) &&
      !(leaveOut.length > 0 && /^(?:allergic|skip|no|without|avoid|bina|dont|like)$/.test(word)),
  );
  return {
    ...read,
    avoid,
    unclear,
    unclearLimit:
      unclear.some((word) => CONTRAST.test(word)) ||
      (avoid.length === 0 && talksOfAllergy(message)),
  };
}

/** The answer to "what should I leave out?": every food in it is one to avoid, not one to order. */
export function answerAvoid(read: Reading, message: string): Reading {
  const foods = normalizeRequest(message)
    .split(/[,.!&]| and | or | aur | ya /)
    .map((part) =>
      part.replace(/^(?:\s|i|im|am|cant|dont|have|eat|like|allergic|to|no|any|the|please)+\b/, ''),
    )
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return {
    ...read,
    avoid: canonical([...read.avoid, ...foods]),
    dishes: [],
    cuisines: [],
    unclear: [],
    unclearLimit: false,
  };
}

/** Does the message name food, rather than only narrow down what was already asked for? */
export const namesFood = (r: Reading): boolean =>
  r.dishes.length + r.cuisines.length > 0 || r.restaurantName !== null || r.delegation;

/** Does it change the rules for this order? */
export const setsLimits = (r: Reading): boolean =>
  r.maxTotalInr !== null ||
  r.maxEtaMinutes !== null ||
  r.avoid.length > 0 ||
  r.diet !== null ||
  r.spiceMin !== null ||
  r.spiceMax !== null ||
  r.notCuisines.length > 0 ||
  r.quick;

/**
 * Adds a message to what the user asked for. Safety only tightens. Everything else belongs to
 * this order, and the latest thing the user said counts.
 */
export function updateLedger({ ledger, question }: ConversationState, r: Reading): Ledger {
  const fresh = (namesFood(r) || r.courses.includes('dessert')) && question?.about !== 'food';
  const base: Ledger = fresh
    ? { ...ledger, ...anyFood(), spiceMin: null, spiceMax: null, quantity: null, cheapest: false }
    : ledger;
  const quantity = (r.dishes.length === 1 ? r.dishes[0]?.quantity : null) ?? r.partySize;
  const notCuisines = unique([...base.notCuisines, ...r.notCuisines]).filter(
    (c) => !r.cuisines.includes(c),
  );
  const latest = <T>(said: T[], before: T[]) => (said.length > 0 ? said : before);
  return {
    ...base,
    diet: !r.diet || r.diet === 'nonveg' ? base.diet : stricterDiet(base.diet ?? r.diet, r.diet),
    avoid: unique([...base.avoid, ...r.avoid]),
    maxTotalInr: r.maxTotalInr ?? base.maxTotalInr,
    maxEtaMinutes: r.maxEtaMinutes ?? base.maxEtaMinutes,
    // "Mild" after "spicy" replaces it, and doesn't ask for both.
    ...((r.spiceMin !== null || r.spiceMax !== null) && {
      spiceMin: r.spiceMin,
      spiceMax: r.spiceMax,
    }),
    quick: r.quick || base.quick,
    cheapest: r.cheaper || base.cheapest,
    dishes: latest(r.dishes, base.dishes),
    cuisines: latest(r.cuisines, base.cuisines).filter((c) => !notCuisines.includes(c)),
    notCuisines,
    courses: latest(r.courses, base.courses),
    tags: latest(r.tags, base.tags),
    nonVeg: r.diet === 'nonveg' || base.nonVeg,
    restaurant: r.restaurantName ?? base.restaurant,
    surprise: r.delegation || base.surprise,
    quantity: quantity ?? base.quantity,
  };
}

/** After an order is placed, the next one starts clean. Diet and allergies stay. */
export const afterOrder = ({ diet, avoid }: Ledger): Ledger => ({ diet, avoid, ...emptyOrder() });
