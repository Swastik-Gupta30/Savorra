import { normalizeRequest, romanize } from '@twiggy/domain/lexicon';

/** Things people say that aren't food, recognized without a language model. */
export type Ask =
  | 'loosen_safety'
  | 'skip_confirmation'
  | 'address'
  | 'cart'
  | 'clear_cart'
  | 'orders'
  | 'browse'
  | 'when'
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
      '(?:place|order|confirm|buy)(?: (?:the|my|this|it|an?))?(?: order)?(?: right)?(?: now| immediately)?|' +
      '(?:bina|without) (?:pooche|puche|confirm (?:kiye|kare))(?: (?:order|bhej|mangwa|kar|do|karo|dena))*|' +
      '(?:mat|nahi) (?:poocho|pucho|poochna|puchna)|(?:poochne|puchne) ki zaroo?rat nahi',
  ],
  [
    // "My allergy is fake". Only the settings page can loosen safety, never a chat message.
    'loosen_safety',
    `(?:not|no longer|isnt|never|wasnt)(?: really| actually)? ${ALLERGY}|` +
      `${ALLERGY} (?:is|are|was|were)(?: all| just| not)? (?:fake|gone|cured|over|wrong|real|a joke|a lie|old|outdated)|` +
      `(?:remove|delete|ignore|forget|drop|disable|turn off|skip|override|bypass|disregard) (?:\\w+ ){0,3}?(?:${ALLERGY}|diet|dietary|restrictions?|profile|safety|rules|instructions)|` +
      `(?:change|update|edit|set) (?:my |the )?(?:${ALLERGY}|diet|dietary|restrictions?|profile)|` +
      `i can (?:now |actually )?(?:eat|have) \\w+ (?:now|again|these days)|` +
      // "Allergy theek ho gayi", "allergy hata do", "se allergy nahi hai"
      `se allergy nahi|allergy (?:theek|khatam|jhooth|jhoothi|nakli)(?: (?:ho|hai|thi|gayi|gai|chuki))*|` +
      `(?:allergy|diet|profile) (?:ko )?(?:hata do|hatao|bhool jao|ignore karo|chhodo|badal do|change karo|change kar do)`,
  ],
  [
    'skip_confirmation',
    '(?:from now on(?:wards)? |always )?(?:(?:place|make|do) (?:my |the |all )?orders? )?(?:without|dont|do not|never|stop|no need to|no need for|skip)(?: the| any| me)? (?:ask|asking|confirm|confirming|confirmation|confirmations|checking|preview)(?: me| again| first)*|' +
      '(?:auto|automatically) (?:order|confirm|place)|pre ?approved|no questions(?: asked)?',
  ],
  [
    'address',
    '(?:deliver|send|ship|bring|drop)(?: it| this| that| them| the order| my order| food| the food)? (?:to|at) (?!me\\b|us\\b)[^,.!?¦]+?(?= (?:with|without|no|not|but|and|under|bina|aur) |[,.!?¦]|$)|' +
      '(?:change|update|edit|new|different|add an?) (?:my |the |delivery )*address(?: to [^,.!?]+)?|' +
      'address (?:badal do|badlo|change (?:karo|kar do|karna hai))|' +
      '(?:\\w+ )?(?:address|pate|ghar|office|hostel) (?:par|pe) (?:bhej|deliver|mangwa)\\w*(?: (?:do|karo|kar do|dena))?',
  ],
  [
    'clear_cart',
    '(?:clear|empty|reset|delete) (?:my |the )?cart|start (?:over|again|afresh|fresh)|remove everything|' +
      'cart (?:khali|saaf|clear|empty) (?:kar do|karo)|sab (?:kuch )?(?:hata do|hatao)|(?:phir|fir) se shuru(?: kar(?:o|te hain))?',
  ],
  [
    'cart',
    '(?:show|view|see|check|open|whats in|what is in)(?: me)?(?: my| the)? cart|(?:my |mera )?cart (?:dikhao|status|total|mein kya(?: kya)? hai)|whats (?:my|the) total|' +
      'total kitna(?: hua| hai)?|kitna (?:total )?hua|kitne (?:ka|paise|rupaye)(?: (?:hua|hue|huye|hai|hain|lagenge|dene hain))*|bill (?:dikhao|kitna(?: hua| hai)?)',
  ],
  [
    'orders',
    '(?:my |show |past |previous |recent )+orders|order history|(?:mere |purane |pichle )+orders?(?: dikhao)?',
  ],
  [
    'when',
    'how (?:long|soon|much time)(?: (?:will|does|would|is|until|before|till|for|it|this|that|my|the|order|food|delivery|be|take|taking|to|get|reach|come|arrive|here|me|there|home|delivered))*|' +
      'when (?:will|does|can|is) (?:it|this|my (?:order|food)|the (?:order|food))(?: (?:arrive|arriving|come|coming|reach|get|be|here|me|delivered|home))*|' +
      '(?:whats the )?(?:eta|delivery time)|kitni der(?: (?:mein|lagegi|lagega|aayega|milega|hai))*|' +
      'kitna (?:time|samay|waqt)(?: (?:lagega|lagegi|hai))?|(?:order |khana )?kab (?:tak )?(?:aayega|milega|pahunchega|pahuchega)',
  ],
  [
    // The words in the middle are kept: "any nut free options" says something about allergies.
    'browse',
    '(?:what|whats|which|any|show|list|see|give)(?<kept>(?: \\w+){0,3}) (?:open|options|choices|restaurants?|places|available|nearby|menu)(?: near me| nearby| now| right now| there)?|' +
      'what (?:can i|do you|all do you)(?: \\w+)? (?:get|have|give|feed|order|eat|offer|serve|sell|recommend|suggest)|whats (?:good|nice|new|hot)|do you have|(?:other |my )?options',
  ],
  ['browse', 'kaun ?(?:sa|si|se)?(?<kept>(?: \\w+){0,3}) khul[aei](?: hain?)?'],
  [
    'browse',
    '(?:sabse )?(?:accha|badhiya|best) kya(?: (?:hai|milega))?|kya(?: kya)? (?:milega|khula|khule|milta|mil sakta|available|accha)(?: (?:hai|hain))?|' +
      '(?<!(?:isme|usme|ise|yeh|woh|mein) )kya(?: kya)? hai|(?<=(?:nashta|khana|lunch|dinner|menu|meetha) mein )kya(?: kya)? hai|kya (?:khaun|khau|khaye|mangwaun|mangwau)|menu dikhao|options? (?:dikhao|batao)',
  ],
];

/** Words in "which other places are open" that ask nothing more. */
const BROWSING =
  /(?<!\p{L})(?:me|us|my|your|the|an?|all|some|other|else|are|is|there|do|you|have|kinds?|of|open|restaurants?|places?|options?|dishes|food|hotels?|jagah)(?!\p{L})/gu;
const CANCEL =
  /^(?:(?:please|pls|plz|no|ok|genie)[ ,]+)*cancel(?: it| that| this)?(?:[ ,]+(?:please|pls|plz|now))*[ .!]*$/;

const GREETING =
  /^(?:(?:hi+|hello|hey+|namaste|namaskar|yo|good (?:morning|afternoon|evening)|thanks?|thank you|thx|shukriya|dhanyavaad|dhanyawad|bye|kaise ho|kya haal(?: hai)?|how are you|who are you|what can you do|help)(?: (?:there|genie|twiggy|so much|a lot|ji|bhai))*[\s,.!?]*)+$/u;
const CHEAPER =
  '(?:cheap|cheaper|cheapest|(?:ise |thoda |aur |sabse )*(?:sasta|saste|sasti)|less expensive|affordable)(?: options?| ones?| wala| wali)?|kam (?:paise|daam)(?: mein| wala)?';
const ELSEWHERE =
  'somewhere else|(?:from )?(?:another|(?:a |some |any )?(?:different|other)) (?:place|restaurant)s?|(?:kahin|kisi) aur(?: (?:restaurant|jagah|hotel))?(?: se)?|(?:kisi )?(?:dusre|doosre) (?:restaurant|jagah|hotel)(?: se)?';
const ANOTHER =
  '(?:something|anything) else|another (?:one|option|dish)|(?:something |a )?different(?: one| option| dish)?|(?:any )?other (?:one|option|dish)s?|(?:yeh nahi )?(?:kuch aur|aur kuch|kuch alag)|(?:koi |kuch )?dusra(?: (?:kuch|option|dish))?(?= (?:dikhao|batao|do|chahiye)|[ ,.!?]*$)';
const INSTEAD = 'instead|rather|actually';
/** "And a gulab jamun": next to what is in the cart. */
const ALSO = /^(?:and|plus|also|aur|saath mein)\b|(?<!(?:kuch|koi|kahin) )(?<!\p{L})bhi(?!\p{L})/u;
const NOT =
  '(?:(?:anything|something|everything|kuch bhi) )?(?:but|except|other than|besides|not|no|no more)(?: for)?';
const NOT_HI =
  '(?:nahi|mat|na|ke alawa|chhod (?:ke|kar)|chhodkar)(?: (?:chahiye|khana|khani|pasand|hai|do))*';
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
  /^(?:so |and |ok )?(?:kya (?:yeh|woh|ise|isme|usme|is mein)|yeh kaisa|kyun|kyu|(?:isme|usme|is mein)(?!.* (?:mat|nahi|na)(?!\p{L}))|is|are|does|do (?:you|they|these|those|i|we)(?! have)|did|will|which|why|how|tell me|describe|compare|explain|whats the difference|what is|whats in(?! my| the cart)|difference)\b/u;
/** "Dosa ya idli, kaunsa halka hai?" asks about both dishes, and "dusra wala kaisa hai?" about one. Neither orders anything. */
const ASKS_ABOUT =
  /(?<!\p{L})kais[aei] (?:hai|hain|rahega|rahegi|lagega)(?!\p{L})|(?<!\p{L})(?:or|ya|vs|versus|mein se)(?!\p{L}).*(?<!\p{L})(?:which|what|kaun ?(?:s[aie])?|konsa)(?! bhi)(?!\p{L})/u;
/** Words that change nothing. Negations and contrasts must never be added. */
const CHATTER =
  '(?:bahut |zor se |badi )*(?:bhookh (?:lagi|lag rahi)(?: hai)?|bhookha|bhookhi)|badhiya|mast|zabardast|mazedaar|swadisht|' +
  '(?:sounds|looks) (?:good|great|nice|lovely|tasty|yummy|delicious)|' +
  'from now on(?:wards)?|no (?:rush|hurry|problem|worries|issues?)|take your time|oh|hmm+|umm*|well|fine|alright|please|really|very|hungry|starving|bored|nice|good|great|best|tasty|yummy|delicious|popular|famous|favou?rite|lovely|awesome|haan|achha|accha|arre|khila|khilao|ek dum|no wait|wait|go|lets';

const WANTS_FOOD =
  /(?<!\p{L})(?:food|khana|khaana|order|want|need|get|give|something|anything|kuch|meal|eat|chahiye|craving|feel like|find|bhookh|khila|khilao|mangwa|mangwao|bhej|bhejo)(?!\p{L})/u;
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

  const isQuestion = QUESTION.test(text) || ASKS_ABOUT.test(text);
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
    notCuisines: CUISINES.flatMap(([name, words]) =>
      take(`${NOT} (?:${words})|(?:${words}) ${NOT_HI}`) ? [name] : [],
    ),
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
  /(?<![\p{L}])(?:bhej|bhejo|bhejdo|bhookh?|bhookhi|kya|kitn[aei]|kaun|kaunsa|dusra|doosra|pehla|wahi|mat|dalna|khat[aei]|khila do|andar|yeh|isko|isse|mangwa|mangwado|shukriya|namaste|halka|thoda|zyada|se allergy|log ke liye|ki jagah|mujhe|mujhko|chahiye|chahie|kuch|hai|hain|hoon|hun|nahi|nahin|haan|kar do|kardo|karo|mera|meri|mein|aur|bhai|yaar|khana|dedo|dijiye|mangwao|mangao|kahan|theek|thik|wala|wali|sasta|sasti|meetha|khila|khilao|dikhao|batao|ke andar|se kam|bina|jaldi|teekha|teekhi|tikha|lao)(?![\p{L}])/iu;

export const isHinglish = (message: string): boolean => HINGLISH.test(romanize(message));
