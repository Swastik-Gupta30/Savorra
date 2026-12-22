import type { ProfileOut } from '@twiggy/schemas';

export type Diet = ProfileOut['diet'];
export type Allergen = ProfileOut['allergens'][number];

export const DIETS: { diet: Diet; name: string; about: string; dish: string }[] = [
  {
    diet: 'nonveg',
    name: 'Everything',
    about: 'Meat, fish, eggs and vegetables',
    dish: 'Hyderabadi Chicken Biryani',
  },
  {
    diet: 'eggetarian',
    name: 'Eggetarian',
    about: 'Vegetarian food and eggs',
    dish: 'Egg Fried Rice',
  },
  { diet: 'veg', name: 'Vegetarian', about: 'No meat, fish or eggs', dish: 'Paneer Butter Masala' },
  { diet: 'jain', name: 'Jain', about: 'Vegetarian, without root vegetables', dish: 'Jeera Rice' },
];

export const ALLERGENS: { allergen: Allergen; name: string; about: string }[] = [
  { allergen: 'peanut', name: 'Peanuts', about: 'chikki, some chaats' },
  { allergen: 'tree_nut', name: 'Tree nuts', about: 'cashew, almond, pistachio' },
  { allergen: 'dairy', name: 'Dairy', about: 'paneer, ghee, curd' },
  { allergen: 'gluten', name: 'Gluten', about: 'roti, noodles, pav' },
  { allergen: 'soy', name: 'Soy', about: 'soy sauce, tofu' },
  { allergen: 'egg', name: 'Egg', about: 'egg rice, brownies' },
  { allergen: 'shellfish', name: 'Shellfish', about: 'prawn, crab' },
  { allergen: 'fish', name: 'Fish', about: 'fish fry, curries' },
  { allergen: 'sesame', name: 'Sesame', about: 'til, some sauces' },
  { allergen: 'mustard', name: 'Mustard', about: 'tadka, pickles' },
];

export const BUDGETS = [200, 350, 500, 800] as const;
