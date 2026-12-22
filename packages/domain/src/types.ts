export const DIETS = ['nonveg', 'eggetarian', 'veg', 'jain'] as const; // least to most strict
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = [
  'peanut',
  'tree_nut',
  'dairy',
  'gluten',
  'soy',
  'egg',
  'shellfish',
  'fish',
  'sesame',
  'mustard',
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const COURSES = ['main', 'breakfast', 'snack', 'side', 'dessert'] as const;
export type Course = (typeof COURSES)[number];

export const VARIANTS = ['Combo', 'Large', 'Regular', 'Special'] as const;
export type Variant = (typeof VARIANTS)[number];

export interface LatLng {
  lat: number;
  lng: number;
}
