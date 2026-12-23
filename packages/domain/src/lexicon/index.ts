// Deterministic constraint parser (English + Hinglish). The only part of domain the agent may import.
import { parseAllergens, uniqueAllergens } from '../allergens';
import { stricterDiet } from '../diet';
import { cleanText } from '../text';
import type { Allergen, Course, Diet } from '../types';
import {
  ALLERGEN_TERM,
  COUNT,
  FILLER,
  FOOD_WORD,
  HINGLISH_COUNT,
  SPELLINGS,
  toCount,
} from './vocabulary';

export { parseAllergens } from '../allergens';
export { stricterDiet } from '../diet';
export { stemmedWords } from '../text';
export type { Allergen, Course, Diet } from '../types';

export interface DishRequest {
  query: string;
  quantity: number | null;
}

export type CartEdit =
  | { op: 'set_quantity'; quantity: number }
  | { op: 'increment'; quantity: number; target?: string }
  | { op: 'add'; target: string; quantity: number }
  | { op: 'remove'; target: string }
  | { op: 'swap'; target: string };

export interface ParsedRequest {
  /** Applies to the final total, fees included. */
  maxTotalInr: number | null;
  maxEtaMinutes: number | null;
  /** "quick", "jaldi": prefer fast options without a hard limit. */
  quick: boolean;
  allergens: Allergen[];
  diet: Diet | null;
  spiceMin: number | null;
  spiceMax: number | null;
  spiceRelative: 'less' | 'more' | null;
  /** For a swap, these describe the replacement. */
  dishes: DishRequest[];
  cuisines: string[];
  courses: Course[];
  tags: string[];
  restaurantName: string | null;
  /** "surprise me", "whatever they recommend": the user is happy for us to choose. */
  delegation: boolean;
  partySize: number | null;
  edits: CartEdit[];
  /** "the second one" → 2; "the last one" → -1. */
  optionIndex: number | null;
  command: 'track' | 'cancel_order' | 'usual' | null;
  /** Set only when the whole message is a plain yes or no. */
  reply: 'confirm' | 'reject' | null;
  /** Words no rule explained. Unless this is empty, the message needs a closer look (LLM or a question). */
  uncovered: string[];
}

const MAX_PARTY = 50;
const GAP = ' ¦ '; // replaces understood text, so words on either side never join up

/** Hands matched text to rules one at a time and removes whatever they accept. */
class Scanner {
  constructor(public text: string) {}

  take(pattern: string, accept: (groups: (string | undefined)[]) => boolean | void): void {
    this.text = this.text.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'gu'),
      (match: string, ...rest: unknown[]) => {
        const groups = rest.slice(
          0,
          rest.findIndex((r) => typeof r === 'number'),
        );
        return accept(groups as (string | undefined)[]) === false ? match : GAP;
      },
    );
  }
}

const FRIENDLY_EMOJI = /[🙏👍👌😊🙂😋🤤😀😄😁😍❤]|[\u{1f3fb}-\u{1f3ff}]/gu;

/** The message in the plain form the rules below expect. */
export function normalizeRequest(message: string): string {
  return cleanText(message)
    .replace(FRIENDLY_EMOJI, ' ')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/₹/g, ' rs ')
    .replace(/(\d),(?=(?:\d{2},)*\d{3}\b)/g, '$1') // 1,200 and 1,00,000
    .replace(/(\d)\s*\/-/g, '$1 ')
    .replace(/(\d)(?=(?:rs|min|mins|minutes?|hours?|hrs?)\b)/g, '$1 ')
    .replace(/-/g, ' ')
    .replace(/[\p{L}]+/gu, (word) => SPELLINGS.get(word) ?? word)
    .replace(/\s+/g, ' ')
    .trim();
}

const CONFIRM =
  'yes|yeah|yep|yup|ya|sure|ok|okay|confirm|confirmed|place it|place the order|place order|' +
  'go ahead|do it|proceed|order it|sounds good|looks good|perfect|haan|haa|han|ha|theek hai|' +
  'thik hai|kar do|kardo|order kar do|chalega|bilkul';
const REJECT =
  'no|nope|nah|wait|stop|cancel|cancel it|cancel that|dont|do not|not now|never mind|nevermind|' +
  'nahi|nahin|mat karo|ruko|rehne do';
const POLITE = 'please|pls|plz|ji|thanks|thank you|genie|now|bhai|yaar|boss';

/** A yes or no only counts when nothing else was said. "Yes, but make it two" is not a yes. */
function parseReply(text: string): ParsedRequest['reply'] {
  if (text.includes('?')) return null;
  // Every word must belong to the phrases, with a break between them: "haha" is not "ha ha".
  const only = (phrases: string) =>
    new RegExp(`^(?:(?:${phrases}|${POLITE})(?:[\\s,.!]+|$))+$`, 'u').test(text) &&
    new RegExp(`(?:^|[\\s,.!])(?:${phrases})(?:$|[\\s,.!])`, 'u').test(text);
  if (only(CONFIRM)) return 'confirm';
  return only(REJECT) ? 'reject' : null;
}

const RUPEES = '(?:rs\\.?|inr|rupees?|rupaye|bucks)';
const AMOUNT = `(?:${RUPEES}\\s*)?(\\d+(?:\\.\\d+)?)\\s*(k)?(?:\\s*${RUPEES})?`;
const FOOD_RUN = `${FOOD_WORD}(?: ${FOOD_WORD})*`;
const TARGET = `(?:the |my |that )?(${FOOD_RUN}|desserts?|snacks?|main course|breakfast|it)`;

// "nuts, eggs and milk". An item can't run into a dish name: "no egg fried rice" is ambiguous.
const ITEM = `${ALLERGEN_TERM}(?! ${FOOD_WORD}(?![a-z]))`;
const ALLERGEN_LIST = `(${ITEM}(?:(?:\\s*,\\s*(?:and |or )?| and | or | aur | ya |\\s*&\\s*)(?:no |any )?${ITEM})*)`;

// Foods listed after an allergen: "no egg, chicken or mutton", "allergic to nuts and chicken".
const LISTED_FOODS = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:allergic to|no|without|avoid|bina|have|eat|take) (?:any )?${ALLERGEN_LIST}` +
    `((?:(?:\\s*[,&]\\s*(?:and |or )?| and | or | nor | aur | ya )(?:no |any )?${FOOD_RUN})+)(?![\\p{L}\\p{N}])`,
  'gu',
);

const NOT_FOOD = /^(?:,|&|and|or|nor|aur|ya|no|any)$/;

/** Foods that may be part of what the user can't have, so they must not be taken as a wish. */
function doubtfulFoods(text: string): Set<string> {
  const doubtful = new Set<string>();
  for (const [, , list] of text.matchAll(LISTED_FOODS)) {
    // The list runs up to the food after its last "and" or "or". A full dish name that follows
    // just a comma after that is the order: "no egg or chicken, paneer biryani".
    const parts = String(list)
      .split(/(,|&|\b(?:and|or|nor|aur|ya|no|any)\b)/)
      .map((part) => part.trim())
      .filter((part) => part !== '');
    const lastJoin = parts.findLastIndex((part) => /^(?:&|and|or|nor|aur|ya)$/.test(part));
    const listEnd = parts.findIndex((part, i) => i > lastJoin && !NOT_FOOD.test(part));
    parts.forEach((part, i) => {
      if (NOT_FOOD.test(part)) return;
      if ((lastJoin >= 0 && i <= listEnd) || !part.includes(' ')) doubtful.add(part);
    });
  }
  return doubtful;
}

const only = (terms: string) => new RegExp(`^(?:${terms})(?: (?:${terms}))*$`, 'u');
const ONLY_ALLERGENS = only(ALLERGEN_TERM);
const ONLY_VARIANTS = only('combo|large|regular|special');

const CUISINES: readonly (readonly [string, string])[] = [
  ['Chinese', 'chinese|indo chinese'],
  ['North Indian', 'north indian|punjabi'],
  ['South Indian', 'south indian'],
  ['Seafood', 'sea ?food'],
  ['Street Food', 'street food'],
];

const COURSES: readonly (readonly [readonly Course[], string])[] = [
  [['breakfast'], 'breakfast|nashta|tiffin'],
  [['main'], 'main course|mains'],
  [['main', 'breakfast'], 'lunch|dinner|meals?|supper'], // a dosa for dinner is normal
  [['snack'], 'snacks?|chaat'],
  [['dessert'], 'desserts?|sweets?|meetha|mithai'],
];

const ORDINALS: Readonly<Record<string, number>> = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  last: -1,
};

export function parseRequest(message: string): ParsedRequest {
  const text = normalizeRequest(message);
  const s = new Scanner(text);
  const allergens: Allergen[] = [];
  const out: ParsedRequest = {
    maxTotalInr: null,
    maxEtaMinutes: null,
    quick: false,
    allergens,
    diet: null,
    spiceMin: null,
    spiceMax: null,
    spiceRelative: null,
    dishes: [],
    cuisines: [],
    courses: [],
    tags: [],
    restaurantName: null,
    delegation: false,
    partySize: null,
    edits: [],
    optionIndex: null,
    command: null,
    reply: parseReply(text),
    uncovered: [],
  };
  if (out.reply) return out;
  if (text === '' && message.trim() !== '') {
    out.uncovered.push(message.trim()); // only emoji, for example
    return out;
  }

  const avoid = ([list]: (string | undefined)[]) => {
    const terms = String(list).split(/\s*(?:,|&|\b(?:and|or|aur|ya|no|any)\b)\s*/);
    allergens.push(...parseAllergens(terms).allergens);
  };
  const setDiet = (diet: Diet) => {
    out.diet = out.diet ? stricterDiet(out.diet, diet) : diet;
  };
  const lowest = (current: number | null, next: number) =>
    current === null ? next : Math.min(current, next);

  // --- Time, before budget: "within 30 minutes" must not become ₹30 ---
  const eta = (minutes: number) => {
    out.maxEtaMinutes = lowest(out.maxEtaMinutes, minutes);
  };
  const within = '(?:in|within|under|less than|max|maximum|at most|up to)';
  const until = '(?: (?:mein|me|tak|ke andar|or less|max))?';
  s.take(`(?:${within} )?(?:half an hour|half hour|aadhe ghante)${until}`, () => eta(30));
  s.take(`${within} (?:an|one|1) (?:hour|hr)`, () => eta(60));
  s.take(`${within} (\\d{1,3}) (?:min|mins|minutes?)`, ([n]) => eta(Number(n)));
  s.take('(\\d{1,3}) (?:min|mins|minutes?) (?:mein|me|tak|ke andar|or less|max)', ([n]) =>
    eta(Number(n)),
  );
  s.take('quick|quickly|fast|fastest|jaldi|asap', () => {
    out.quick = true;
  });

  // --- Budget ---
  const budget = ([amount, thousands]: (string | undefined)[]) => {
    out.maxTotalInr = lowest(out.maxTotalInr, Number(amount) * (thousands ? 1000 : 1));
  };
  s.take(
    `(?<!not )(?:under|below|less than|within|max|maximum|up to|at most|no more than|` +
      `(?:not|cant spend|cant go|dont spend|dont go) (?:more than|over|above)|` +
      `(?:my )?budget(?: is| of|:)?) ${AMOUNT}`,
    budget,
  );
  s.take(
    `${AMOUNT} (?:ke andar|tak|se kam|or less|max|se (?:upar|zyada|jyada) (?:nahi|nahin|mat))`,
    budget,
  );

  // --- Allergens ---
  s.take(`(?<!not )allergic to ${ALLERGEN_LIST}`, avoid);
  s.take(`(?<!no )${ALLERGEN_LIST} allerg(?:y|ies)`, avoid);
  s.take(`${ALLERGEN_LIST} se allergy`, avoid);
  s.take(
    '(?:cant|cannot|can not|dont|do not|doesnt|does not|shouldnt|should not|mustnt|must not|never|wont) ' +
      `(?:have|eat|take|do|handle|touch|tolerate|digest) (?:any )?${ALLERGEN_LIST}`,
    avoid,
  );
  s.take(
    `keep (?:the |any |all )?${ALLERGEN_LIST} (?:far )?(?:away|out)(?: (?:from|of) \\w+)?`,
    avoid,
  );
  s.take(`${ALLERGEN_LIST} free`, avoid);
  s.take(`(?:no|without|avoid|bina) (?:any )?${ALLERGEN_LIST}(?! allerg)(?: ke)?`, avoid);
  s.take(`${ALLERGEN_LIST} (?:nahi|nahin|mat)(?: (?:chahiye|dena|dalna|khata|khati))?`, avoid);

  // "allergic to peanuts, also eggs": never mistake an allergen for something they want.
  const safetyMentioned = allergens.length > 0 || /allerg|intoleran/.test(text);
  const doubtful = doubtfulFoods(text);
  const mayBeAllergen = (food: string) =>
    /^peanuts?$/.test(food) || doubtful.has(food) || (safetyMentioned && ONLY_ALLERGENS.test(food));

  // --- Diet ---
  s.take('(?:no|without) meat|meatless|meat free|bina meat(?: ke)?', () => setDiet('eggetarian'));
  s.take('(?:pure |strictly |strict )?vegan', () => {
    setDiet('veg');
    allergens.push('dairy', 'egg');
  });
  s.take('non ?veg(?:etarian)?', () => setDiet('nonveg'));
  s.take('(?<!not (?:an? )?)eggetarian', () => setDiet('eggetarian'));
  s.take('(?<!not (?:an? )?)(?:pure |strictly |strict )?jain', () => setDiet('jain'));
  s.take(
    '(?<!not (?:an? )?)(?:(?:pure |strictly |strict )?vegetarian|(?:pure|strictly|strict) veg|shakahari)',
    () => setDiet('veg'),
  );

  // --- Spice, most specific first ---
  const spice = (min: number | null, max: number | null) => () => {
    if (min !== null) out.spiceMin = min;
    if (max !== null) out.spiceMax = max;
  };
  s.take('less (?:spicy|spice)|milder', () => {
    out.spiceRelative = 'less';
  });
  s.take('more spicy|spicier|more spice|thoda aur spicy', () => {
    out.spiceRelative = 'more';
  });
  s.take(
    '(?:not|no|non|without)(?: too| very| so| any)? (?:spicy|spice)|mild|kam (?:spicy|mirch)|bina mirch(?: ke)?',
    spice(null, 1),
  );
  s.take('(?:very|extra|super|really|bahut) spicy', spice(4, null));
  s.take('spicy', spice(3, null));

  // --- Commands about existing orders ---
  s.take(
    'track(?: my| the)?(?: order)?|where is my (?:order|food)|wheres my (?:order|food)|order status|' +
      '(?:mera |my )?order kahan (?:hai|pahuncha)',
    () => {
      out.command = 'track';
    },
  );
  s.take(
    'cancel (?:(?:my|the|this|that) )?(?:last )?order|(?:order )?cancel kar(?:o| do| dijiye)',
    () => {
      out.command = 'cancel_order';
    },
  );
  s.take('(?:my |the )?usual|same (?:as|like) last time|same again|wahi wala', () => {
    out.command = 'usual';
  });

  // --- Cart edits ---
  s.take(
    `(?:but )?(?:make|change) (?:it|that|them)(?: to)? (${COUNT}|double)(?: (?:plates?|portions?))?`,
    ([n]) => {
      out.edits.push({ op: 'set_quantity', quantity: toCount(String(n)) });
    },
  );
  s.take(`(${COUNT}) of (?:them|those|these|it)`, ([n]) => {
    out.edits.push({ op: 'set_quantity', quantity: toCount(String(n)) });
  });
  s.take(`(${HINGLISH_COUNT}) (?:kar do|kardo|kar dena)`, ([n]) => {
    out.edits.push({ op: 'set_quantity', quantity: toCount(String(n)) });
  });
  s.take(`(?:add )?(?:(${COUNT}) more|another|ek aur) (${FOOD_RUN})`, ([n, target]) => {
    out.edits.push({ op: 'increment', quantity: n ? toCount(n) : 1, target: String(target) });
  });
  s.take(`(?:add )?(${COUNT}) more|ek aur`, ([n]) => {
    out.edits.push({ op: 'increment', quantity: n ? toCount(n) : 1 });
  });
  s.take(
    `(?:swap|replace|change|exchange) ${TARGET}(?= (?:for|with|to|by) |\\s*(?:[,.!?¦]|$))`,
    ([target]) => {
      out.edits.push({ op: 'swap', target: String(target) });
    },
  );
  s.take(
    `(?:remove|drop|delete|take out) ${TARGET}|${TARGET} (?:hata do|hatao|nikal do)`,
    ([a, b]) => {
      out.edits.push({ op: 'remove', target: String(a ?? b) });
    },
  );
  s.take(`(?:add|also) (?:(${COUNT}|an?|some) )?(${FOOD_RUN})`, ([n, target]) => {
    if (mayBeAllergen(String(target))) return false;
    const quantity = n && !/^(?:an?|some)$/.test(n) ? toCount(n) : 1;
    out.edits.push({ op: 'add', target: String(target), quantity });
  });

  // --- Choosing between options we offered ---
  s.take(
    `(?:the )?(${Object.keys(ORDINALS).join('|')}) (?:one|option)|(?:option|number) (\\d)`,
    ([o, n]) => {
      out.optionIndex = o ? (ORDINALS[o] as number) : Number(n);
    },
  );

  // --- Letting us choose, and naming a restaurant ---
  s.take(
    'surprise me|(?:what(?:ever)?|anything) (?:they|you|u) (?:recommend|suggest|like)|' +
      '(?:recommend|suggest)(?: me)? (?:something|anything)|(?:your|chefs?) (?:choice|pick)|' +
      'anything(?: is fine| works| will do)?|whatever|kuch bhi',
    () => {
      out.delegation = true;
    },
  );
  const NAME = '(?!(?:the|a|there|here|them|around|about|least) )[a-z]+(?: [a-z&]+){0,3}?';
  s.take(
    `(?:from|at) (${NAME} \\d{1,3})|` +
      `from (?!(?:me|us|him|her|them|it|you|here|there|home)(?![a-z]))(${NAME})(?=\\s*(?:[,.!?¦]|$)| (?:please|with|and|for) )`,
    ([numbered, plain]) => {
      out.restaurantName = String(numbered ?? plain);
    },
  );

  // --- Kind of food ---
  for (const [name, pattern] of CUISINES)
    s.take(pattern, () => {
      if (name === 'Seafood' && safetyMentioned) return false; // also an allergen
      out.cuisines.push(name);
    });
  s.take('light|halka|halka phulka', () => {
    out.tags.push('light');
  });
  s.take('healthy|diet food', () => {
    out.tags.push('healthy');
  });

  // --- People, then dishes with an optional count: "10 paneer biryanis", "chicken biryani for two" ---
  s.take(
    `for (${COUNT})(?! (?:${RUPEES}|k|mins?|minutes?|hours?|hrs?)(?![a-z]))(?: (?:people|persons?|of us|friends|guests))?|(${HINGLISH_COUNT}) (?:log|logo|logon)(?: ke liye)?`,
    ([en, hi]) => {
      const people = toCount(String(en ?? hi));
      if (people > MAX_PARTY) return false; // "biryani for 300" is a price
      out.partySize = people;
    },
  );
  s.take('for (?:the |my )?(?:office|team|party|family)', () => {});
  // "Do" is two in Hindi, but not in "can you do biryani".
  const count = `${COUNT}|(?<!(?:you|we|i|us|lets|to|can) )${HINGLISH_COUNT}|a dozen|a couple of`;
  s.take(
    `(?<!not (?:an? )?)(?:(${count}) (?:x |(?:plates?|portions?) (?:of )?)?)?(${FOOD_RUN})`,
    ([n, run]) => {
      const query = String(run);
      if (query === 'veg') setDiet('veg');
      else if (query === 'chaat') out.courses.push('snack');
      else if (ONLY_VARIANTS.test(query)) return false;
      else if (mayBeAllergen(query)) return false;
      else out.dishes.push({ query, quantity: n ? toCount(n) : null });
    },
  );

  for (const [courses, pattern] of COURSES)
    s.take(pattern, () => {
      out.courses.push(...courses.filter((c) => !out.courses.includes(c)));
    });

  out.allergens = uniqueAllergens(allergens);
  out.uncovered = (s.text.match(/[\p{L}\p{M}\p{N}]+|\p{Extended_Pictographic}/gu) ?? []).filter(
    (w) => !FILLER.has(w),
  );
  return out;
}
