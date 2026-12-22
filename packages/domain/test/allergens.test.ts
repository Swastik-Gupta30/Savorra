import { describe, expect, it } from 'vitest';
import {
  BASE_DISHES,
  allergenConflicts,
  allergenExposure,
  containsPhrase,
  enrichDish,
  parseAllergens,
  splitDishName,
  type Allergen,
} from '../src/index';

describe('parseAllergens', () => {
  it.each<[string, Allergen[]]>([
    ['nuts', ['peanut', 'tree_nut']],
    ['Peanuts', ['peanut']],
    ['tree_nut', ['tree_nut']],
    ['tree nuts', ['tree_nut']],
    ['cashews', ['tree_nut']],
    ['paneer', ['dairy']],
    ['maida', ['gluten']],
    ['eggs', ['egg']],
    ['prawns', ['shellfish']],
    ['seafood', ['shellfish', 'fish']],
    ['Shell fish', ['shellfish']],
    ['shell-fish', ['shellfish']],
    ['treenuts', ['tree_nut']],
    ['crustaceans', ['shellfish']],
    ['til', ['sesame']],
  ])('%s', (term, expected) => {
    expect(parseAllergens([term])).toEqual({ allergens: expected, customTerms: [] });
  });

  it('keeps unknown terms, removes duplicates and skips blanks', () => {
    expect(parseAllergens(['milk', 'dairy', 'Mushrooms', 'mushroom', ' '])).toEqual({
      allergens: ['dairy'],
      customTerms: ['mushroom'],
    });
  });
});

describe('allergenConflicts', () => {
  const dish = {
    name: 'Aloo Paratha (Large)',
    effectiveAllergens: ['dairy', 'gluten'] as Allergen[],
  };

  it('reports matching allergens and custom terms', () => {
    expect(
      allergenConflicts(dish, { allergens: ['gluten', 'soy'], customTerms: ['aloo'] }),
    ).toEqual(['gluten', 'aloo']);
    expect(allergenConflicts(dish, { allergens: ['peanut'], customTerms: ['mushroom'] })).toEqual(
      [],
    );
  });

  it('matches custom terms as whole words, ignoring plurals', () => {
    expect(containsPhrase('Chocolate Brownie', 'brownies')).toBe(true);
    expect(containsPhrase('Rice Bowl', 'ice')).toBe(false);
    expect(containsPhrase('Rice Bowl', '  ')).toBe(false);
  });
});

describe('enrichment', () => {
  it('splits only real variants', () => {
    expect(splitDishName('Paneer Biryani (Large)')).toEqual({
      baseName: 'Paneer Biryani',
      variant: 'Large',
    });
    expect(splitDishName('Veg Thali (Coastal) (Combo)').baseName).toBe('Veg Thali (Coastal)');
    expect(splitDishName('Veg Thali (Coastal)').variant).toBeNull();
  });

  it('adds allergens the dataset misses, and never removes any', () => {
    expect(enrichDish('Fish Fry (Regular)', []).effectiveAllergens).toEqual(['fish']);
    expect(enrichDish('Bhel Puri', ['peanut'])).toMatchObject({
      course: 'snack',
      inferredAllergens: ['gluten'],
      effectiveAllergens: ['peanut', 'gluten'],
    });
    expect(enrichDish('Masala Dosa', ['dairy']).effectiveAllergens).toEqual(['dairy']);
  });

  it('knows 46 base dishes and refuses unknown ones', () => {
    expect(Object.keys(BASE_DISHES)).toHaveLength(46);
    expect(() => enrichDish('Mystery Stew', [])).toThrow('No enrichment entry');
  });

  it('computes the share of a menu containing each allergen', () => {
    expect(
      allergenExposure([
        { effectiveAllergens: ['soy', 'egg'] },
        { effectiveAllergens: ['soy'] },
        { effectiveAllergens: [] },
        { effectiveAllergens: ['soy'] },
      ]),
    ).toEqual({ soy: 0.75, egg: 0.25 });
  });
});

describe('phrases that mention an allergen', () => {
  it.each([
    ['peanut butter', ['peanut']],
    ['Peanut-Butter', ['peanut']],
    ['dairy products', ['dairy']],
    ['peanuts and cashews', ['peanut', 'tree_nut']],
    ['nuts (all kinds)', ['peanut', 'tree_nut']],
    ['coconut', []],
  ])('%s', (phrase, allergens) => {
    expect(parseAllergens([phrase]).allergens).toEqual(allergens);
  });

  it('matches every spelling of chilli in a dish name', () => {
    const dish = { name: 'Chilli Paneer (Large)', effectiveAllergens: [] };
    for (const word of ['chilli', 'chillies', 'chilly', 'Chillis'])
      expect(allergenConflicts(dish, parseAllergens([word])), word).toHaveLength(1);
  });
});
