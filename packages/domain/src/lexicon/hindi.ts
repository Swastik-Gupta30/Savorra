// Hindi, in either script. Everything becomes the plain Latin words and digits the parser knows, so
// "मूंगफली से एलर्जी है, दो सौ तक" and "moongfali se allergy hai, 200 tak" are the same request.

const SCHWA = 'ə'; // the "a" that every consonant carries, and that speech often drops
const VIRAMA = '्';
const NUKTA = '़';
const NASAL = 'ं';

const CONSONANTS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ...{ क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'ch', ज: 'j', झ: 'jh', ञ: 'n' },
    ...{ ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n' },
    ...{ प: 'p', फ: 'f', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', ळ: 'l' },
    ...{ श: 'sh', ष: 'sh', स: 's', ह: 'h' },
  }),
);
/** What a dot below changes: ज is "j", and ज़ is "z". */
const DOTTED: ReadonlyMap<string, string> = new Map([
  ['j', 'z'],
  ['d', 'r'],
  ['dh', 'rh'],
]);
const VOWELS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ...{ अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o' },
    ...{ औ: 'au', ऑ: 'o', ऍ: 'e' },
  }),
);
const VOWEL_SIGNS: ReadonlyMap<string, string> = new Map([
  ['ा', 'a'],
  ['ि', 'i'],
  ['ी', 'i'],
  ['ु', 'u'],
  ['ू', 'u'],
  ['ृ', 'ri'],
  ['े', 'e'],
  ['ै', 'ai'],
  ['ो', 'o'],
  ['ौ', 'au'],
  ['ॉ', 'o'],
  ['ॅ', 'e'],
]);

/** Words that would be mistaken for another one if they were only spelled by their sound. */
const WORDS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ...{ में: 'mein', मैं: 'main', तीन: 'teen', छः: 'chhe', छे: 'chhe', छह: 'chhe', सात: 'saat' },
    ...{ आठ: 'aath', दस: 'dus', साठ: 'sixty', बीस: 'bees', तीस: 'tees', अंडर: 'under', फॉर: 'for' },
    ...{
      चाट: 'chaat',
      नट: 'nut',
      नट्स: 'nuts',
      एग: 'egg',
      क्रीम: 'cream',
      चीज: 'cheese',
      बटर: 'butter',
    },
    ...{ हाफ: 'half', नो: 'no', नॉट: 'not', विदाउट: 'without', फ्री: 'free', मीट: 'meat' },
  }),
);

/** Borrowed words and names, from how they sound to how they are written. */
const BORROWED: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ...{ elarji: 'allergy', alarji: 'allergy', ailarji: 'allergy', elerji: 'allergy' },
    ...{ deyri: 'dairy', dudh: 'doodh', ghi: 'ghee', makkhan: 'butter', ata: 'atta', tri: 'tree' },
    ...{ gehun: 'wheat', kekra: 'kekda', kraib: 'crab', pron: 'prawn', sifud: 'seafood' },
    ...{ vej: 'veg', nonvej: 'nonveg', vigan: 'vegan', vejiteriyan: 'vegetarian' },
    ...{ brauni: 'brownie', chikan: 'chicken', choklet: 'chocolate', kostal: 'coastal' },
    ...{
      kari: 'curry',
      kastard: 'custard',
      dam: 'dum',
      fraid: 'fried',
      frut: 'fruit',
      frai: 'fry',
    },
    ...{ grild: 'grilled', haidrabadi: 'hyderabadi', jira: 'jeera', karahi: 'kadai' },
    ...{ karhai: 'kadai', khichri: 'khichdi', leman: 'lemon', makhni: 'makhani', matan: 'mutton' },
    ...{ manchuriyan: 'manchurian', milet: 'millet', maisur: 'mysore', nudals: 'noodles' },
    ...{ kvinoa: 'quinoa', rasamlai: 'rasmalai', rais: 'rice', rol: 'roll', sambhar: 'sambar' },
    ...{ shejvan: 'schezwan', sprauts: 'sprouts', vara: 'vada', bhatura: 'bhature' },
    ...{ sauth: 'south', indiyan: 'indian', chainij: 'chinese', strit: 'street', fud: 'food' },
    ...{ dinar: 'dinner', lanch: 'lunch', brekfast: 'breakfast', dejart: 'dessert' },
    ...{ spaisi: 'spicy', minat: 'minute', rupae: 'rupaye', rupye: 'rupaye', rupya: 'rupaye' },
    ...{ bajat: 'budget', ordar: 'order', kainsil: 'cancel', kanfarm: 'confirm', plij: 'please' },
    ...{ oke: 'ok', yas: 'yes', yar: 'yaar', adhe: 'aadhe', mangava: 'mangwa', mangva: 'mangwa' },
    ...{ aega: 'aayega', lie: 'liye', ayega: 'aayega', fulka: 'phulka', dhanyavad: 'dhanyawad' },
    ...{ vala: 'wala', vali: 'wali', vale: 'wale', vahi: 'wahi', jalde: 'jaldi' },
  }),
);

/** Peanut decides who can eat what, and speech recognition spells it in many ways. */
const PEANUT = /म[ूु](?:ं|न्|म्)?ग ?[फप]़?ल(?:ी|ि)(?:यां|यों)?|पीनट्?स?/gu;
const WORD = /[\u0900-\u0963\u0970-\u097f]+/gu;
const CONSONANT = '(?:kh|gh|ch|jh|th|dh|bh|sh|rh|[b-df-hj-np-tv-z])';
/** A silent vowel in the middle of a word: "चटनी" is "chatni". */
const SILENT = new RegExp(
  `(?<=[aeiou${SCHWA}]${CONSONANT})${SCHWA}(?=${CONSONANT}[aeiou${SCHWA}])`,
  'gu',
);
const SILENT_END = new RegExp(`(?<=[aeiou${SCHWA}].*)${SCHWA}$`, 'u');

const lastSilent = (spelled: string): number => [...spelled.matchAll(SILENT)].at(-1)?.index ?? -1;

function bySound(word: string): string {
  const sounds: string[] = [];
  for (const char of word) {
    const consonant = CONSONANTS.get(char);
    const sign = VOWEL_SIGNS.get(char);
    if (consonant) sounds.push(consonant, SCHWA);
    else if (char === VIRAMA) sounds.pop();
    else if (char === NUKTA) {
      const [dotted = '', vowel = ''] = sounds.splice(-2);
      sounds.push(DOTTED.get(dotted) ?? dotted, vowel);
    } else if (sign) sounds.splice(-1, 1, sign);
    else if (char === NASAL) sounds.push('n');
    else sounds.push(VOWELS.get(char) ?? '');
  }
  let spelled = sounds.join('').replace(SILENT_END, '');
  // From the end, one at a time: dropping one keeps the vowel before it.
  for (let at = lastSilent(spelled); at >= 0; at = lastSilent(spelled))
    spelled = spelled.slice(0, at) + spelled.slice(at + 1);
  return spelled.replaceAll(SCHWA, 'a').replace(/n(?=[pbm])/g, 'm');
}

/** Writes Hindi script in Latin letters, as people type it. Any other text stays as it is. */
export function romanize(text: string): string {
  return text
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x966))
    .replace(/[।॥]/g, '. ')
    .replaceAll('ँ', NASAL)
    .replace(PEANUT, 'peanut')
    .replace(WORD, (word) => {
      const known = WORDS.get(word);
      if (known) return known;
      const spelled = bySound(word);
      return BORROWED.get(spelled) ?? spelled;
    });
}

const UNITS: Readonly<Record<string, number>> = {
  ...{ ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8 },
  ...{ nau: 9, das: 10, dus: 10, dedh: 1.5, dhai: 2.5, one: 1, two: 2, three: 3, four: 4, five: 5 },
  ...{ six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, derh: 1.5 },
};
const TENS: Readonly<Record<string, number>> = {
  ...{
    das: 10,
    dus: 10,
    pandrah: 15,
    bees: 20,
    pachees: 25,
    pachchees: 25,
    pachchis: 25,
    tees: 30,
    paintees: 35,
  },
  ...{ chalis: 40, chaalis: 40, chalees: 40, pachas: 50, pachaas: 50, sattar: 70, pachattar: 75 },
  ...{ assi: 80, nabbe: 90, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 },
  ...{ sixty: 60, seventy: 70, eighty: 80, ninety: 90 },
};
const oneOf = (numbers: Readonly<Record<string, number>>) => Object.keys(numbers).join('|');
const HUNDREDS = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(sadhe|saadhe|sarhe) )?(?:(${oneOf(UNITS)}|\\d{1,2}) )?(sau|hundred|hazaar|hazar|hajar|thousand)` +
    `(?: (?:and )?(${oneOf(TENS)})(?! (?:min|plate|log)))?(?![\\p{L}\\p{N}])`,
  'gu',
);
/** "Two fifty" is a price. */
const TWO_FIFTY = /(?<![\p{L}\p{N}])(two|three|four|five|six|seven|eight|nine) fifty(?!\p{L})/gu;
/** A bare "bees" or "forty" is only a number next to something that is counted or limited. */
const COUNTED = new RegExp(
  `(?<![\\p{L}\\p{N}])(${oneOf(TENS)})(?= (?:min|rs|rupee|rupaye|rupay|bucks|ke andar|tak |tak$|se kam))`,
  'gu',
);

/** Writes amounts as digits: "dhai sau" is 250, "ek sau bees" is 120 and "bees minute" is 20 minutes. */
export function readNumbers(text: string): string {
  return text
    .replace(HUNDREDS, (_all, half, unit: string | undefined, scale: string, rest?: string) => {
      const count = (unit ? (UNITS[unit] ?? Number(unit)) : 1) + (half ? 0.5 : 0);
      const more = rest ? (TENS[rest] as number) : 0;
      return String(count * (scale === 'sau' || scale === 'hundred' ? 100 : 1000) + more);
    })
    .replace(/(?<!\d)(\d{1,2}000) (\d{3})(?!\d)/g, (_all, a, b) => String(Number(a) + Number(b)))
    .replace(TWO_FIFTY, (_all, unit: string) => String((UNITS[unit] as number) * 100 + 50))
    .replace(COUNTED, (word) => String(TENS[word]));
}
