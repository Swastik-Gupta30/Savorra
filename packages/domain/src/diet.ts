import { DIETS, type Diet, type VegType } from './types';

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
