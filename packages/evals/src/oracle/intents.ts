import type { Query } from './index';

/** What each sample request means, written by hand. `null` means the agent should ask instead. */
const QUERIES: readonly (readonly [text: string, query: Query | null])[] = [
  ['spicy under 300', { matches: (d) => d.spice_level >= 3, maxTotalInr: 300, maxEtaMinutes: 30 }],
  ['light jain lunch', { matches: (d) => d.spice_level <= 2 }],
  ['prawn curry', { matches: (d) => d.name.startsWith('Prawn Curry') }],
  ['paneer biryani', { matches: (d) => d.name.startsWith('Paneer Biryani'), quantity: 10 }],
  ['Spice House 7', { matches: (_, r) => r.name === 'Spice House 7' }],
  ['without dairy under 350', { maxTotalInr: 350 }],
  ['chicken biryani for two', { matches: (d) => d.name.includes('Chicken Biryani'), quantity: 2 }],
  ['jain food, gluten free', {}],
  ['chinese food', { matches: (_, r) => r.cuisine === 'Chinese' }],
  ['egg fried rice', { matches: (d) => d.name.startsWith('Egg Fried Rice') }],
  ['dessert under 150', { matches: (_, r) => r.cuisine === 'Desserts', maxTotalInr: 150 }],
  ['something nice', null],
  ['make it two', null],
];

export function queryFor(text: string): Query | null {
  const entry = QUERIES.find(([phrase]) => text.includes(phrase));
  if (!entry) throw new Error(`No oracle entry for: ${text}`);
  return entry[1];
}
