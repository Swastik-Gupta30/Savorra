/** How each kind of dish looks in a bowl, seen from above. Drawn by `ui/katori.tsx`. */
export type Food =
  | { kind: 'gravy'; base: string; swirl?: string; bits: string; bit?: 'cube' | 'curl' }
  | { kind: 'rice'; base: string; bits: string[]; egg?: true }
  | { kind: 'balls'; pool: string; ball: string; count: number; ring?: true; top?: string }
  | { kind: 'chunks'; bed: string; piece: string; count: number; extra?: string }
  | { kind: 'mix'; base: string; colours: string[] }
  | { kind: 'noodles'; base: string; strand: string; bits: string[] }
  | { kind: 'dosa'; base: string; chutney: string }
  | { kind: 'flat'; base: string; char: string }
  | { kind: 'pair'; bread: string; side: string }
  | { kind: 'idli' | 'roll' | 'thali' };

const GREEN = '#5b8a32';

const DISHES: Readonly<Record<string, Food>> = {
  'Aloo Paratha': { kind: 'flat', base: '#e2b463', char: '#96571f' },
  'Bhel Puri': {
    kind: 'mix',
    base: '#dba850',
    colours: ['#f4d690', '#bf3f1d', GREEN, '#8a4a1b'],
  },
  'Butter Chicken': { kind: 'gravy', base: '#d65a1c', swirl: '#ffe6c4', bits: '#a63a10' },
  'Chettinad Chicken': { kind: 'gravy', base: '#6e2c12', bits: '#3f1608' },
  'Chicken Kathi Roll': { kind: 'roll' },
  'Chilli Paneer': { kind: 'chunks', bed: '#8f1f10', piece: '#f2b975', count: 8, extra: GREEN },
  'Chocolate Brownie': { kind: 'chunks', bed: '#f3e2c4', piece: '#4a2414', count: 3 },
  'Chole Bhature': { kind: 'pair', bread: '#ebba61', side: '#7a3a14' },
  'Crab Masala': { kind: 'gravy', base: '#a8330f', bits: '#f0693a', bit: 'curl' },
  Dabeli: { kind: 'pair', bread: '#e9b567', side: '#8f2a12' },
  'Dal Makhani': { kind: 'gravy', base: '#5a2410', swirl: '#f6e0c4', bits: '#38140a' },
  'Egg Biryani': { kind: 'rice', base: '#eab64c', bits: ['#8c3a16', GREEN], egg: true },
  'Egg Fried Rice': { kind: 'rice', base: '#f2d98f', bits: ['#f0b91f', GREEN, '#d9622b'] },
  'Fish Fry': { kind: 'chunks', bed: '#7aa03f', piece: '#d98a2b', count: 4 },
  'Fruit Custard': {
    kind: 'mix',
    base: '#f6dc8a',
    colours: ['#d23b2f', '#7cb342', '#f08a24', '#7b2d5b'],
  },
  'Grilled Chicken Bowl': { kind: 'chunks', bed: '#c9d59a', piece: '#b8692a', count: 5 },
  'Gulab Jamun': { kind: 'balls', pool: '#c98a3c', ball: '#6b2a10', count: 5 },
  'Hyderabadi Chicken Biryani': {
    kind: 'rice',
    base: '#e9a93a',
    bits: ['#8c3a16', '#fff6dc', GREEN],
  },
  'Idli Sambar': { kind: 'idli' },
  'Jeera Rice': { kind: 'rice', base: '#fbf3de', bits: ['#7a5426', GREEN] },
  'Kadai Paneer': { kind: 'gravy', base: '#b5371a', bits: '#fbe9c8', bit: 'cube' },
  'Kung Pao Chicken': {
    kind: 'chunks',
    bed: '#7a2a10',
    piece: '#c4702e',
    count: 7,
    extra: '#e0b46c',
  },
  'Lemon Rice': { kind: 'rice', base: '#f5d444', bits: ['#8a4a1b', GREEN] },
  'Masala Dosa': { kind: 'dosa', base: '#dda044', chutney: '#f4efdf' },
  'Medu Vada': { kind: 'balls', pool: '#e8dcc0', ball: '#c47a2c', count: 4, ring: true },
  'Millet Khichdi': { kind: 'rice', base: '#dcb867', bits: ['#e0762b', GREEN] },
  'Mutton Biryani': { kind: 'rice', base: '#d9973a', bits: ['#5c2410', '#fff6dc'] },
  'Mysore Masala Dosa': { kind: 'dosa', base: '#bb5822', chutney: '#c8401f' },
  'Paneer Biryani': { kind: 'rice', base: '#edb84c', bits: ['#fffaf0', '#fffaf0', GREEN] },
  'Paneer Butter Masala': {
    kind: 'gravy',
    base: '#e0701f',
    swirl: '#ffeccd',
    bits: '#fff0d2',
    bit: 'cube',
  },
  'Paneer Tikka Salad': {
    kind: 'chunks',
    bed: '#86a94a',
    piece: '#eaa556',
    count: 6,
    extra: '#c43b2a',
  },
  'Pani Puri': { kind: 'balls', pool: '#6f8f3a', ball: '#dba044', count: 6, top: GREEN },
  'Pav Bhaji': { kind: 'pair', bread: '#e6a94e', side: '#b8321a' },
  'Peanut Chikki': { kind: 'chunks', bed: '#f6e6c6', piece: '#b56a22', count: 4, extra: '#e7c08a' },
  'Prawn Curry': { kind: 'gravy', base: '#e0822a', bits: '#ffc0a0', bit: 'curl' },
  'Quinoa Salad': { kind: 'mix', base: '#efe0b8', colours: ['#c1441f', GREEN, '#f0c648'] },
  Rasmalai: { kind: 'balls', pool: '#fff0cf', ball: '#f6d670', count: 4, top: '#7d9c3f' },
  'Rava Upma': { kind: 'rice', base: '#f3e1a8', bits: ['#8a4a1b', GREEN, '#e0762b'] },
  'Rogan Josh': { kind: 'gravy', base: '#96200f', bits: '#4c0f06' },
  'Schezwan Fried Rice': { kind: 'rice', base: '#d4552a', bits: ['#f7d9a8', GREEN] },
  'Sprouts Chaat': { kind: 'mix', base: '#a9bd62', colours: ['#e9efc4', '#c43b2a', '#6e7f2c'] },
  'Vada Pav': { kind: 'pair', bread: '#e6ad58', side: '#d58a26' },
  'Veg Dum Biryani': { kind: 'rice', base: '#efc25a', bits: ['#e0762b', GREEN, '#fffaf0'] },
  'Veg Hakka Noodles': {
    kind: 'noodles',
    base: '#d9a04a',
    strand: '#f3cc82',
    bits: [GREEN, '#e0622b', '#f6efe0'],
  },
  'Veg Manchurian': { kind: 'balls', pool: '#5a2410', ball: '#94411a', count: 6, top: GREEN },
  'Veg Thali': { kind: 'thali' },
};

/** "Pav Bhaji (Special) from Urban Junction 109" is drawn as pav bhaji. */
export const foodOf = (name: string): Food | null =>
  DISHES[name.replace(/ (?:\(|from ).*$/, '')] ?? null;
