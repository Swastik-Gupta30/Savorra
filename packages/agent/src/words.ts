import { stemmedWords } from '@twiggy/domain/lexicon';
import type { DishOut, PreviewOut } from '@twiggy/schemas';
import type { Ledger } from './state';

/** ₹120.60, ₹2,412 */
export const inr = (rupees: number): string =>
  `₹${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

export const listed = (items: readonly string[], joiner = 'and'): string =>
  items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} ${joiner} ${items.at(-1)}`;

export const readable = (term: string): string => term.replaceAll('_', ' ');
export const times = (quantity: number, name: string): string =>
  quantity === 1 ? name : `${quantity} × ${name}`;

/** Are all these words in the name? "gulab jamuns" is in "Gulab Jamun (Regular)". */
export function names(name: string, wanted: string): boolean {
  const present = new Set(stemmedWords(name));
  const words = stemmedWords(wanted);
  return words.length > 0 && words.every((word) => present.has(word));
}

/** The kind of food asked for, in words: "light Chinese food", "paneer biryani", "dessert". */
export function describeFood(l: Ledger): string {
  const spice = l.spiceMin !== null ? 'spicy' : l.spiceMax !== null ? 'mild' : '';
  if (l.dishes.length > 0)
    return `${spice} ${listed(
      l.dishes.map((d) => d.query),
      'or',
    )}`.trim();
  const courses = l.courses.includes('main') ? 'meal' : l.courses.join(' or ');
  const kind = [spice, ...l.tags, ...l.cuisines, courses].filter(Boolean).join(' ');
  return kind === '' ? 'food' : courses === '' ? `${kind} food` : kind;
}

const KIND = { veg: 'vegetarian', egg: 'with egg', nonveg: 'non-vegetarian' } as const;

/** "vegetarian, spice 3/5, contains gluten" */
export function dishFacts(
  d: Pick<DishOut, 'veg_type' | 'spice_level' | 'allergens'>,
  hinglish: boolean,
): string {
  const others = d.allergens.filter((a) => !(d.veg_type === 'egg' && a === 'egg')).map(readable);
  const contains = hinglish ? `${listed(others, 'aur')} hai` : `contains ${listed(others)}`;
  return [
    KIND[d.veg_type],
    `spice ${d.spice_level}/5`,
    ...(others.length > 0 ? [contains] : []),
  ].join(', ');
}

/** What a preview found that the user must hear about before saying yes. */
export function previewWarnings(p: PreviewOut, hinglish: boolean): string[] {
  const warnings: string[] = [];
  if (p.required_acknowledgements.includes('OVER_DEFAULT_BUDGET')) {
    const detail = p.checks.find((c) => c.check === 'budget')?.detail ?? '';
    const amount = Number(/usual budget ₹([\d,.]*\d)/.exec(detail)?.[1]?.replaceAll(',', ''));
    const budget = amount > 0 ? inr(amount) : 'budget';
    warnings.push(
      hinglish ? `Yeh aapke usual ${budget} se zyada hai.` : `That is above your usual ${budget}.`,
    );
  }
  const kitchen = p.restaurant.cross_contact_warnings.map((w) => readable(w.allergen));
  if (kitchen.length > 0)
    warnings.push(
      hinglish
        ? `Dhyan dein: is kitchen mein ${listed(kitchen, 'aur')} bhi banta hai.`
        : `Note: this kitchen also cooks with ${listed(kitchen)}.`,
    );
  return warnings;
}
