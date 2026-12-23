import { ALLERGEN_TERMS } from '../allergens';
import { BASE_DISHES } from '../enrichment';
import { VARIANTS } from '../types';

/** Common misspellings and transliterations, applied before anything else. */
export const SPELLINGS: ReadonlyMap<string, string> = new Map([
  ['biriyani', 'biryani'],
  ['biriyanis', 'biryani'],
  ['briyani', 'biryani'],
  ['biryanis', 'biryani'],
  ['panner', 'paneer'],
  ['panir', 'paneer'],
  ['chilly', 'chilli'],
  ['chili', 'chilli'],
  ['alu', 'aloo'],
  ['parantha', 'paratha'],
  ['daal', 'dal'],
  ['teekha', 'spicy'],
  ['tikha', 'spicy'],
  ['teekhi', 'spicy'],
  ['tikhi', 'spicy'],
  ['masaledar', 'spicy'],
  ['bohot', 'bahut'],
  ['bohut', 'bahut'],
  ['upto', 'up to'],
  // Hinglish has no fixed spelling, so the rules below only ever see one of them.
  ...(
    [
      ['nahi', 'nahin nhi nahii nehi nai'],
      ['chahiye', 'chahie chaiye chaahiye chahiyee chahea'],
      ['kar do', 'kardo krdo kardijiye'],
      ['kar', 'kr'],
      ['rehne', 'rahne'],
      ['karo', 'kro'],
      ['de do', 'dedo dedijiye'],
      ['bhej do', 'bhejdo'],
      ['hata do', 'hatado'],
      ['mangwa do', 'mangwado mangado mangwadijiye'],
      ['mangwa lo', 'mangwalo mangalo'],
      ['mangwa', 'manga mangva'],
      ['mangwao', 'mangao mangvao mangwaao'],
      ['doodh', 'dudh dood dud'],
      ['meetha', 'mitha meethi'],
      ['bhookh', 'bhook bhuk bhukh'],
      ['bhookha', 'bhukha bhuka bhooka bhukhi bhookhi'],
      ['zyada', 'jyada jada zada ziyada'],
      ['thoda', 'thora thodi thode'],
      ['mirch', 'mirchi'],
      ['nashta', 'nashte naashta naashte'],
      ['theek', 'thik thek'],
      ['accha', 'acha achha achcha achi achhi acchi'],
      ['pehla', 'pahla pehli pahli'],
      ['dusra', 'doosra dusri doosri'],
      ['teesra', 'tisra teesri tisri'],
      ['akhri', 'aakhri aakhiri akhiri'],
      ['wala', 'waala vala'],
      ['yeh', 'ye'],
      ['hoon', 'hun hu'],
      ['ise', 'isko isse ishe'],
      ['daal', 'dalo daalo daaldo'],
      ['bhai', 'bhaiya bhaiyya bhaia'],
      ['rupaye', 'rupay rupya rupaiya rupaiye'],
      ['aayega', 'ayega aega aayegi ayegi'],
    ] as const
  ).flatMap(([usual, others]) => others.split(' ').map((other) => [other, usual] as const)),
]);

const anyOf = (terms: readonly string[]) =>
  `(?:${[...terms]
    .sort((a, b) => b.length - a.length)
    .map((t) => (t.endsWith('y') ? `${t.slice(0, -1)}(?:y|ies)` : `${t}(?:e?s)?`))
    .join('|')})`;

const dishWords = Object.keys(BASE_DISHES)
  .flatMap((name) => name.toLowerCase().split(/[^a-z]+/))
  .filter(Boolean);

/** Any word used in a dish name, so any run of them ("egg fried rice") is a dish query. */
export const FOOD_WORD = anyOf([
  ...new Set([...dishWords, ...VARIANTS.map((v) => v.toLowerCase())]),
]);

/** Any word or phrase that names an allergen. */
export const ALLERGEN_TERM = anyOf(ALLERGEN_TERMS);

const NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  dozen: 12,
  couple: 2,
  double: 2,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  dus: 10,
  das: 10,
};

/** English and Hinglish counts. Bare "do" is too common in English, so rules opt in to Hinglish. */
export const COUNT =
  '(?:\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)';
export const HINGLISH_COUNT =
  '(?:\\d{1,3}|ek|do|teen|chaar|char|paanch|panch|chhe|saat|aath|nau|dus|das)';
export const toCount = (text: string) => {
  const word = text.replace(/^a | of$/g, '');
  return NUMBERS[word] ?? Number(word);
};

const words = (text: string) => text.trim().split(/\s+/);

/**
 * Words that carry no constraint. Negations and contrasts ("not", "except", "avoid") are
 * deliberately missing: if a rule didn't explain them, the message was not fully understood.
 */
export const FILLER = new Set(
  words(`
    a an the this that these those it its i im me my mine we us our you your he she they them
    is are am be was were will would can could should shall may do does did have has had having
    make add want wants need needs like love get getting give bring find show order orders ordering buy
    fetch deliver delivered delivery arrive arrives arriving come comes coming reach reaches reaching
    please pls plz kindly thanks thank hi hello hey genie twiggy yes ok okay
    some something any food foods item items dish dishes eat eating to of for in on at by with and
    or so then now today tonight just also from there here which who what how about let lets
    plate plates portion portions serving servings rs rupees inr budget price total cost
    minute minutes min mins time
    mujhe mujhko hume humein hum main mai mera meri mere hai hain ho hoon hu ka ki ke ko se mein
    par aur ya bhi toh to kuch koi chahiye dena de do dijiye lao la lo lena mangwao mangwa mangwana
    khana khane khaana khani khata khati khate khaun khilao khila wala wali wale bhai yaar ji karo
    kar karna karni abhi aaj ab rupaye bhej bhejo bhejna bhejiye dikhao dikha batao bata lagi laga
    kya kaun kaunsa kaunsi yeh wo woh ise iska iske isme uska usme inka apna apni sa si se h tha thi
    raha rahi rahe hota hoti milega milegi mil sakta sakti sakte tum tumhe aap aapka aapki garam
    garma jo hi daal rakhna rakho accha saath chalega chalegi liye
  `),
);
