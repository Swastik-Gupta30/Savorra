import { cleanText } from './text';
import { DIETS, type Allergen, type Diet, type VegType } from './types';

export interface DietFacts {
  vegType: VegType;
  jainFriendly: boolean;
}

export function dietAllows(diet: Diet, dish: DietFacts): boolean {
  switch (diet) {
    case 'nonveg':
      return true;
    case 'eggetarian':
      return dish.vegType !== 'nonveg';
    case 'veg':
      return dish.vegType === 'veg';
    case 'jain':
      return dish.vegType === 'veg' && dish.jainFriendly;
  }
}

/** Requests can tighten a diet but never loosen it, so the stricter one always wins. */
export function stricterDiet(a: Diet, b: Diet): Diet {
  return DIETS.indexOf(a) >= DIETS.indexOf(b) ? a : b;
}

const DIET_NAMES: readonly (readonly [Diet, string, readonly Allergen[]])[] = [
  ['nonveg', 'nonveg|non vegetarian|nonvegetarian|non veg|omnivore|any|none|no restrictions', []],
  ['eggetarian', 'eggetarian|egg|eggitarian|ovo vegetarian', []],
  ['veg', 'veg|vegetarian|pure veg|pure vegetarian|lacto vegetarian', []],
  ['jain', 'jain|jain veg|jain vegetarian', []],
  ['veg', 'vegan', ['dairy', 'egg']], // the closest diet we have, plus what vegans also avoid
];

/** Reads a diet as people and AI assistants write it. Null when it isn't one we can enforce. */
export function parseDiet(text: string): { diet: Diet; allergens: readonly Allergen[] } | null {
  const wanted = cleanText(text)
    .toLowerCase()
    .replace(/[-_ ]+/g, ' ');
  const match = DIET_NAMES.find(([, names]) => names.split('|').includes(wanted));
  return match ? { diet: match[0], allergens: match[2] } : null;
}
