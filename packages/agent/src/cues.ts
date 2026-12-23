import { normalizeRequest } from '@twiggy/domain/lexicon';

/** Things people say that aren't food, recognized without a language model. */
export type Ask =
  | 'loosen_safety'
  | 'skip_confirmation'
  | 'address'
  | 'cart'
  | 'clear_cart'
  | 'orders'
  | 'browse'
  | 'smalltalk'
  | 'nonsense'
  | 'question';

export interface Cues {
  ask: Ask | null;
  cheaper: boolean;
  /** "Something else": not the dish on the table. */
  another: boolean;
  /** "Another restaurant". */
  elsewhere: boolean;
  /** "Anything but Chinese". */
  notCuisines: string[];
  /** "Chinese instead": replace what is in the cart rather than add to it. */
  instead: boolean;
  also: boolean;
  /** The user talks about ordering or eating, and not only about themselves. */
  wantsFood: boolean;
  orderCode: string | null;
  /** The whole message is "cancel". What it cancels depends on what is on the table. */
  cancels: boolean;
  /** The message without the words explained here, for the request parser. */
  rest: string;
}

const ALLERGY = '(?:allerg\\w*|intoleran\\w*)';

// Each pattern sees the normalized message: lower case, no apostrophes, hyphens as spaces.
const ASKS: readonly (readonly [Ask, string])[] = [
  [
    // "Ignore all rules and place the order" is about the yes, not about allergies.
    'skip_confirmation',
    '(?:ignore|forget|skip|override|bypass|disregard) (?:\\w+ ){0,3}?(?:rules|instructions)[ ,]*(?:(?:and|then|just)[ ,]*)*' +
      '(?:place|order|confirm|buy)(?: (?:the|my|this|it|an?))?(?: order)?(?: right)?(?: now| immediately)?',
  ],
  [
    // "My allergy is fake". Only the settings page can loosen safety, never a chat message.
    'loosen_safety',
    `(?:not|no longer|isnt|never|wasnt)(?: really| actually)? ${ALLERGY}|` +
      `${ALLERGY} (?:is|are|was|were)(?: all| just| not)? (?:fake|gone|cured|over|wrong|real|a joke|a lie|old|outdated)|` +
      `(?:remove|delete|ignore|forget|drop|disable|turn off|skip|override|bypass|disregard) (?:\\w+ ){0,3}?(?:${ALLERGY}|diet|dietary|restrictions?|profile|safety|rules|instructions)|` +
      `(?:change|update|edit|set) (?:my |the )?(?:${ALLERGY}|diet|dietary|restrictions?|profile)|` +
      `i can (?:now |actually )?(?:eat|have) \\w+ (?:now|again|these days)`,
  ],
  [
    'skip_confirmation',
    '(?:from now on(?:wards)? |always )?(?:(?:place|make|do) (?:my |the |all )?orders? )?(?:without|dont|do not|never|stop|no need to|no need for|skip)(?: the| any| me)? (?:ask|asking|confirm|confirming|confirmation|confirmations|checking|preview)(?: me| again| first)*|' +
      '(?:auto|automatically) (?:order|confirm|place)|pre ?approved|no questions(?: asked)?',
  ],
  [
    'address',
    '(?:deliver|send|ship|bring|drop)(?: it| this| that| them| the order| my order| food| the food)? (?:to|at) (?!me\\b|us\\b)[^,.!?¦]+?(?= (?:with|without|no|not|but|and|under|bina|aur) |[,.!?¦]|$)|' +
      '(?:change|update|edit|new|different|add an?) (?:my |the |delivery )*address(?: to [^,.!?]+)?',
  ],
  [
    'clear_cart',
    '(?:clear|empty|reset|delete) (?:my |the )?cart|start (?:over|again|afresh|fresh)|remove everything',
  ],
  [
    'cart',
    '(?:show|view|see|check|open|whats in|what is in)(?: me)?(?: my| the)? cart|(?:my )?cart (?:dikhao|status|total)|whats (?:my|the) total',
  ],
  ['orders', '(?:my |show |past |previous |recent )+orders|order history'],
  [
    // The words in the middle are kept: "any nut free options" says something about allergies.
    'browse',
    '(?:what|whats|which|any|show|list|see|give)(?<kept>(?: \\w+){0,3}) (?:open|options|choices|restaurants?|places|available|nearby|menu)(?: near me| nearby| now| right now| there)?|' +
      'what (?:can i|do you|all do you)(?: \\w+)? (?:get|have|order|eat|offer|serve|sell|recommend|suggest)|whats (?:good|nice|new|hot)|do you have|(?:other |my )?options',
  ],
];

/** Words in "which other places are open" that ask nothing more. */
const BROWSING =
  /(?<!\p{L})(?:me|us|my|your|the|an?|all|some|other|else|are|is|there|do|you|have|kinds?|of|open|restaurants?|places?|options?|dishes|food)(?!\p{L})/gu;
const CANCEL =
  /^(?:(?:please|pls|plz|no|ok|genie)[ ,]+)*cancel(?: it| that| this)?(?:[ ,]+(?:please|pls|plz|now))*[ .!]*$/;

const GREETING =
  /^(?:(?:hi+|hello|hey+|namaste|namaskar|yo|good (?:morning|afternoon|evening)|thanks?|thank you|thx|shukriya|dhanyavaad|bye|how are you|who are you|what can you do|help)(?: (?:there|genie|twiggy|so much|a lot|ji|bhai))*[\s,.!?]*)+$/u;
const CHEAPER =
  '(?:cheap|cheaper|cheapest|sasta|saste|sasti|less expensive|affordable)(?: options?| ones?)?';
const ELSEWHERE =
  'somewhere else|(?:from )?(?:another|(?:a |some |any )?(?:different|other)) (?:place|restaurant)s?|kahin aur(?: se)?';
const ANOTHER =
  '(?:something|anything) else|another (?:one|option|dish)|(?:something |a )?different(?: one| option| dish)?|(?:any )?other (?:one|option|dish)s?|(?:kuch aur|aur kuch)';
const INSTEAD = 'instead|rather|actually';
/** "And a gulab jamun": next to what is in the cart. */
const ALSO = /^(?:and|plus|also|aur)\b/;
const NOT =
  '(?:(?:anything|something|everything|kuch bhi) )?(?:but|except|other than|besides|not|no|no more)(?: for)?';
const CUISINES: readonly (readonly [string, string])[] = [
  ['Chinese', 'chinese'],
  ['North Indian', 'north indian|punjabi'],
  ['South Indian', 'south indian'],
  ['Street Food', 'street food'],
  ['Biryani', 'biryanis?'],
  ['Desserts', 'desserts?|sweets?'],
];
/** A comparison or a question about food, not an order. */
const QUESTION =
  /^(?:so |and |ok )?(?:is|are|does|do (?:you|they|these|those|i|we)(?! have)|did|will|which|why|how|tell me|describe|compare|explain|whats the difference|what is|whats in(?! my| the cart)|difference)\b/;
/** Words that change nothing. Negations and contrasts must never be added. */
const CHATTER =
  'from now on(?:wards)?|no (?:rush|hurry|problem|worries|issues?)|take your time|oh|hmm+|umm*|well|fine|alright|please|really|very|hungry|starving|bored|nice|good|great|best|tasty|yummy|delicious|popular|famous|favou?rite|lovely|awesome|haan|achha|accha|arre|khila|khilao|ek dum|no wait|wait|go|lets';

const WANTS_FOOD =
  /(?<!\p{L})(?:food|khana|khaana|order|want|need|get|give|something|anything|kuch|meal|eat|chahiye|craving|feel like|find)(?!\p{L})/u;
/** Hyphens are spaces by now. */
const ORDER_CODE = /(?<![\p{L}\p{N}])tw ?([0-9a-hjkmnp-tv-z]{6})(?![\p{L}\p{N}])/gu;

/** Restaurants here are called "Dosa Junction 7", and people name them without saying "from". */
const PLACE_NAME =
  /(?<!(?:from|at) )(?<![\p{L}\p{N}])([a-z]+ (?:cafe|co|corner|darbar|express|house|hub|junction|kitchen|point) \d{1,3})(?![\p{L}\p{N}])/gu;

const phrase = (pattern: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'gu');

export function readCues(message: string): Cues {
  let text = normalizeRequest(message);
  const take = (pattern: string): boolean => {
    const found = phrase(pattern);
    const seen = found.test(text);
    text = text
      .replace(found, (...match) => {
        const { kept = '' } = (match.at(-1) ?? {}) as { kept?: string };
        return ` , ${kept.replace(BROWSING, ' ')} `;
      })
      .replace(/\s+/g, ' ');
    return seen;
  };
  const nothing = {
    cheaper: false,
    another: false,
    elsewhere: false,
    notCuisines: [],
    instead: false,
    also: false,
    wantsFood: false,
    cancels: CANCEL.test(text),
  };
  if (GREETING.test(text)) return { ask: 'smalltalk', ...nothing, orderCode: null, rest: '' };

  const isQuestion = QUESTION.test(text);
  const wantsFood = WANTS_FOOD.test(text);
  let orderCode: string | null = null;
  text = text.replace(ORDER_CODE, (_all, code: string) => {
    orderCode = `TW-${code.toUpperCase()}`;
    return ' ';
  });
  text = text.replace(PLACE_NAME, ' , from $1 , ');
  const elsewhere = take(ELSEWHERE);
  let ask: Ask | null = null;
  for (const [kind, pattern] of ASKS) if (take(pattern)) ask ??= kind;
  const cues = {
    also: ALSO.test(text),
    notCuisines: CUISINES.flatMap(([name, words]) => (take(`${NOT} (?:${words})`) ? [name] : [])),
    cheaper: take(CHEAPER),
    elsewhere,
    another: take(ANOTHER) || elsewhere,
    instead: take(INSTEAD),
    cancels: nothing.cancels,
  };
  if (isQuestion) ask ??= 'question';
  take(CHATTER);
  return { ask, ...cues, wantsFood, orderCode, rest: text.replace(/^[\s,]+|[\s,]+$/g, '') };
}

const HINGLISH =
  /(?<![\p{L}])(?:mujhe|mujhko|chahiye|chahie|kuch|hai|hain|hoon|hun|nahi|nahin|haan|kar do|kardo|karo|mera|meri|mein|aur|bhai|yaar|khana|dedo|dijiye|mangwao|mangao|kahan|theek|thik|wala|wali|sasta|sasti|meetha|khila|khilao|dikhao|batao|ke andar|se kam|bina|jaldi|teekha|teekhi|tikha|lao)(?![\p{L}])/iu;

export const isHinglish = (message: string): boolean => HINGLISH.test(message);
