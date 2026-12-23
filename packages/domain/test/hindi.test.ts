import { describe, expect, it } from 'vitest';
import { ALLERGEN_TERMS, BASE_DISHES, parseAllergens } from '../src/index';
import { readNumbers, romanize } from '../src/lexicon/hindi';
import { parseRequest, type ParsedRequest } from '../src/lexicon/index';

const EMPTY = parseRequest('');
type Case = [message: string, expected: Partial<ParsedRequest>];
/** Asserts the listed fields, that every other field is empty, and that every word was understood. */
function understands(message: string, expected: Partial<ParsedRequest>) {
  expect(parseRequest(message)).toEqual({ ...EMPTY, ...expected });
}
const dish = (query: string, quantity: number | null = null) => ({ dishes: [{ query, quantity }] });

describe('Hindi script', () => {
  it('spells every dish on the menu the way the menu does', () => {
    const inHindi = {
      'एग बिरयानी': 'egg biryani',
      'हैदराबादी चिकन बिरयानी': 'hyderabadi chicken biryani',
      'मटन बिरयानी': 'mutton biryani',
      'वेज दम बिरयानी': 'veg dum biryani',
      'शेजवान फ्राइड राइस': 'schezwan fried rice',
      'वेज हक्का नूडल्स': 'veg hakka noodles',
      'वेज मंचूरियन': 'veg manchurian',
      'चॉकलेट ब्राउनी': 'chocolate brownie',
      'फ्रूट कस्टर्ड': 'fruit custard',
      'गुलाब जामुन': 'gulab jamun',
      'पीनट चिक्की': 'peanut chikki',
      रसमलाई: 'rasmalai',
      'मिलेट खिचड़ी': 'millet khichdi',
      'क्विनोआ सलाद': 'quinoa salad',
      'स्प्राउट्स चाट': 'sprouts chaat',
      'बटर चिकन': 'butter chicken',
      'छोले भटूरे': 'chole bhature',
      'दाल मखनी': 'dal makhani',
      'जीरा राइस': 'jeera rice',
      'रोगन जोश': 'rogan josh',
      'क्रैब मसाला': 'crab masala',
      'फिश फ्राई': 'fish fry',
      'प्रॉन करी': 'prawn curry',
      'इडली सांभर': 'idli sambar',
      'लेमन राइस': 'lemon rice',
      'मसाला डोसा': 'masala dosa',
      'मेदू वड़ा': 'medu vada',
      'मैसूर मसाला डोसा': 'mysore masala dosa',
      'भेल पूरी': 'bhel puri',
      'चिकन काठी रोल': 'chicken kathi roll',
      दाबेली: 'dabeli',
      'पाव भाजी': 'pav bhaji',
      'वड़ा पाव': 'vada pav',
    };
    const menu = Object.keys(BASE_DISHES).map((name) => name.toLowerCase());
    for (const [hindi, name] of Object.entries(inHindi)) {
      expect(romanize(hindi)).toBe(name);
      expect(menu).toContain(name);
    }
    understands('पनीर बटर मसाला', dish('paneer butter masala'));
    understands('आलू पराठा', dish('aloo paratha'));
    understands('चिली पनीर', dish('chilli paneer'));
    understands('कड़ाही पनीर', dish('kadai paneer'));
  });

  it.each<Case>([
    [
      'मुझे कुछ तीखा चाहिए, ३०० के अंदर, मूंगफली से एलर्जी है।',
      { spiceMin: 3, maxTotalInr: 300, allergens: ['peanut'] },
    ],
    // Speech recognition mixes the scripts, and spells peanut in its own ways.
    [
      'Mujhe kuch teekha chahiye, 300 ke andar, मूंगपली से allergy है.',
      { spiceMin: 3, maxTotalInr: 300, allergens: ['peanut'] },
    ],
    ['मून्ग पली नहीं', { allergens: ['peanut'] }],
    ['भाई, दो मसाला डोसा भेज दो, जल्दी', { ...dish('masala dosa', 2), quick: true }],
    [
      'कुछ मीठा खिलाओ, दूध नहीं चलेगा, दो सौ तक',
      { courses: ['dessert'], allergens: ['dairy'], maxTotalInr: 200 },
    ],
    ['मैं शाकाहारी हूँ', { diet: 'veg' }],
    ['तीन लोगों के लिए खाना', { partySize: 3 }],
    ['तीस मिनट में', { maxEtaMinutes: 30 }],
    ['मेरा ऑर्डर कहां है?', { command: 'track' }],
    ['इसको हटा दो', { edits: [{ op: 'remove', target: 'it' }] }],
    ['हां, कर दो', { reply: 'confirm' }],
    ['हाँ जी, भेज दो', { reply: 'confirm' }],
    ['नहीं', { reply: 'reject' }],
    ['रहने दो', { reply: 'reject' }],
  ])('%s', understands);

  it('knows allergens by their Hindi names', () => {
    const names = { दूध: 'dairy', काजू: 'tree_nut', अंडा: 'egg', झींगा: 'shellfish', मछली: 'fish' };
    for (const [hindi, allergen] of Object.entries({ ...names, मैदा: 'gluten', सोया: 'soy' }))
      expect(parseRequest(`${hindi} से एलर्जी है`)).toMatchObject({
        allergens: [allergen],
        uncovered: [],
      });
    // Also where a client sends only the name.
    expect(parseAllergens(['मूंगफली', 'घी'])).toEqual({
      allergens: ['peanut', 'dairy'],
      customTerms: [],
    });
  });

  it('spells unknown words by their sound, and reports them', () => {
    expect(romanize('ऋतु ने औरत को ज़रूर पढ़ाया, ऑफ')).toBe('ritu ne aurat ko zarur parhaya, of');
    expect(romanize('क़ीमा दुःख')).toBe('kima dukh');
    expect(romanize('़क')).toBe('ka'); // a stray dot
    expect(parseRequest('पिज़्ज़ा चाहिए').uncovered).toEqual(['pizza']);
    expect(romanize('masala dosa, 2 plates')).toBe('masala dosa, 2 plates');
  });
});

describe('amounts in words', () => {
  it.each([
    ['do sau', '200'],
    ['dhai sau', '250'],
    ['saadhe teen sau', '350'],
    ['ek sau bees', '120'],
    ['do hazaar paanch sau', '2500'],
    ['sau rupaye', '100 rupaye'],
    ['5 hundred', '500'],
    ['two fifty', '250'],
    ['three hundred and fifty', '350'],
    ['bees minute', '20 minute'],
    ['teen sau bees minute mein', '300 20 minute mein'],
    ['do samose', 'do samose'],
    ['forty winks', 'forty winks'],
  ])('%s', (words, digits) => expect(readNumbers(words)).toBe(digits));
});

describe('everyday Hinglish', () => {
  const MEAL: ParsedRequest['courses'] = ['main', 'breakfast'];
  it.each<Case>([
    ['do sau ke andar kuch do', { maxTotalInr: 200 }],
    ['300 k andar', { maxTotalInr: 300 }],
    ['300 ka budget hai', { maxTotalInr: 300 }],
    ['500 se zyada nahi', { maxTotalInr: 500 }],
    ['under two fifty', { maxTotalInr: 250 }],
    ['ek ghante mein', { maxEtaMinutes: 60 }],
    ['fatafat bhej', { quick: true }],

    ['kaju badam nahi khata', { allergens: ['tree_nut'] }],
    ['doodh ke bina', { allergens: ['dairy'] }],
    ['bagair anda ke', { allergens: ['egg'] }],
    ['isme nuts mat dalna', { allergens: ['peanut', 'tree_nut'] }],
    ['mujhe paneer pasand nahi', { allergens: ['dairy'] }],
    ['gluten se problem hai', { allergens: ['gluten'] }],
    ['nonveg nahi khata', { diet: 'veg' }],
    ["I don't eat non-veg", { diet: 'veg' }],
    ['no non-veg food', { diet: 'veg' }],
    ['meat nahi khati', { diet: 'eggetarian' }],
    ['sirf veg', { diet: 'veg' }],

    ['mirchi kam rakhna', { spiceMax: 1 }],
    ['zyada teekha mat karna', { spiceMax: 1 }],
    ['thoda teekha chalega', { spiceMin: 2, spiceMax: 3 }],
    ['I do not like spicy food', { spiceMax: 1 }],
    ["can't handle spice", { spiceMax: 1 }],
    ['hates spice', { spiceMax: 1 }],
    ['a little spicy', { spiceMin: 2, spiceMax: 3 }],
    ['thoda kam teekha', { spiceRelative: 'less' }],
    ['aur teekha wala', { spiceRelative: 'more' }],

    ['halka phulka khana', { tags: ['light'] }],
    ['raat ka khana', { courses: MEAL }],
    ['pet bhar ke khana chahiye', { courses: MEAL }],
    ['chai ke saath kuch', { courses: ['snack'] }],
    ['jo tumhe theek lage', { delegation: true }],
    ['tum hi batao', { delegation: true }],
    ['apni pasand se kuch de do', { delegation: true }],

    ['teen plate kar do', { edits: [{ op: 'set_quantity', quantity: 3 }] }],
    [
      'paneer ki jagah chicken kar do',
      { edits: [{ op: 'swap', target: 'paneer' }], ...dish('chicken') },
    ],
    ['meetha hata do', { edits: [{ op: 'remove', target: 'dessert' }] }],
    ['dusra wala', { optionIndex: 2 }],
    ['number do', { optionIndex: 2 }],
    ['pichli baar wala', { command: 'usual' }],
    ['order cancel karna hai', { command: 'cancel_order' }],
  ])('%s', understands);

  it.each([
    'haan mangwa do',
    'bhejdo',
    'jaldi bhej do',
    'kar do order',
    'pakka',
    'haan yeh kar do',
  ])('is a yes: %s', (message) => expect(parseRequest(message).reply).toBe('confirm'));
  it.each(['nahi chahiye', 'nhi', 'mat bhejo', 'abhi nahi', 'na', 'yeh nahi chahiye'])(
    'is a no: %s',
    (message) => expect(parseRequest(message).reply).toBe('reject'),
  );
  it.each([
    'na bhejo',
    'haan mat bhejo',
    'nahi bhej do',
    'kar do na',
    'haan lekin do kar do',
    'haan par bina mirch ke',
    'theek nahi hai',
    'bhej do?',
    'kya kar do',
    'do bhej do',
    'haan 300 tak',
    'मत भेजो, हां',
  ])('is never a yes: %s', (message) => expect(parseRequest(message).reply).not.toBe('confirm'));

  it.each([
    ['kuch bhi lekin tel wala nahi', ['lekin', 'tel', 'nahi']],
    ['300 se kam nahi', ['nahi']],
    ['kam se kam do', ['kam', 'kam']],
    ['chicken mat bhejna', ['mat']],
  ])('admits what it cannot place in: %s', (message, uncovered) =>
    expect(parseRequest(message).uncovered).toEqual(uncovered),
  );

  // Whatever the wording, an allergen is either recorded or flagged as not understood.
  it.each([
    (x: string) => `${x} nahi khata`,
    (x: string) => `${x} mat dalna`,
    (x: string) => `bina ${x} ke biryani`,
    (x: string) => `${x} ke bina kuch do`,
    (x: string) => `${x} na ho`,
    (x: string) => `${x} nahi chalega, kuch meetha do`,
    (x: string) => `${x} se problem hai`,
    (x: string) => `soya ${x} nahi khata`,
    (x: string) => `${x} wala nahi chahiye`,
    (x: string) => `${x} suit nahi karta`,
    (x: string) => `doctor ne ${x} mana kiya hai`,
    (x: string) => `meri beti ${x} nahi kha sakti`,
  ])('allergen wording %#', (phrase) => {
    for (const term of ALLERGEN_TERMS) {
      const { allergens } = parseAllergens([term]);
      const parsed = parseRequest(phrase(term));
      const recorded = allergens.every((a) => parsed.allergens.includes(a));
      expect(recorded || parsed.uncovered.length > 0, phrase(term)).toBe(true);
    }
  });

  it('knows peanuts however speech recognition spells them', () => {
    // Each of these came back from a speech model, or from people typing by ear.
    const heard = ['मूंपली', 'मून्पली', 'मूंगपली', 'moongfali', 'mungphali', 'moong phali', 'munafli'];
    for (const name of [...heard, 'moomphali', 'mumfali'])
      expect(parseRequest(`Mujhe kuch tika chahiye, ${name} se allergy hai`)).toMatchObject({
        allergens: ['peanut'],
        spiceMin: 3,
        uncovered: [],
      });
    expect(parseRequest('moong dal, paneer tika').allergens).toEqual([]);
    expect(parseRequest('monopoly').uncovered).toEqual(['monopoly']);
  });

  it('stays fast on hostile input', () => {
    const started = Date.now();
    for (const text of [
      'मसाला '.repeat(1500),
      'क'.repeat(4000),
      'do sau '.repeat(1200),
      'mo'.repeat(3000),
      `m${'a'.repeat(5000)}`,
      'kaju badam '.repeat(800),
      'nahi '.repeat(1500),
    ])
      parseRequest(text);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
