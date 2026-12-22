import { uniqueAllergens } from './allergens';
import { VARIANTS, type Allergen, type Course, type Variant } from './types';

/** Bump when enrichment or sanitizer output changes, so the seed rewrites the catalog. */
export const ENRICHMENT_VERSION = 1;

interface BaseDish {
  cuisine: string;
  course: Course;
  tags: readonly string[];
  /** Allergens the dataset leaves out but the dish clearly contains. Only ever added. */
  inferred?: readonly Allergen[];
}

/** The 46 dishes behind all 3,000 menu items (docs/DATABASE_DESIGN.md §4.4). */
export const BASE_DISHES: Readonly<Record<string, BaseDish>> = {
  'Egg Biryani': { cuisine: 'Biryani', course: 'main', tags: ['rice'] },
  'Hyderabadi Chicken Biryani': { cuisine: 'Biryani', course: 'main', tags: ['rice'] },
  'Mutton Biryani': { cuisine: 'Biryani', course: 'main', tags: ['rice'] },
  'Paneer Biryani': { cuisine: 'Biryani', course: 'main', tags: ['rice'] },
  'Veg Dum Biryani': { cuisine: 'Biryani', course: 'main', tags: ['rice'] },
  'Chilli Paneer': { cuisine: 'Chinese', course: 'main', tags: ['starter'] },
  'Egg Fried Rice': { cuisine: 'Chinese', course: 'main', tags: ['rice'] },
  'Kung Pao Chicken': { cuisine: 'Chinese', course: 'main', tags: [] },
  'Schezwan Fried Rice': { cuisine: 'Chinese', course: 'main', tags: ['rice'] },
  'Veg Hakka Noodles': { cuisine: 'Chinese', course: 'main', tags: ['noodles'] },
  'Veg Manchurian': { cuisine: 'Chinese', course: 'main', tags: ['starter', 'fried'] },
  'Chocolate Brownie': { cuisine: 'Desserts', course: 'dessert', tags: [] },
  'Fruit Custard': { cuisine: 'Desserts', course: 'dessert', tags: ['light'] },
  'Gulab Jamun': { cuisine: 'Desserts', course: 'dessert', tags: ['fried'] },
  'Peanut Chikki': { cuisine: 'Desserts', course: 'dessert', tags: [] },
  Rasmalai: { cuisine: 'Desserts', course: 'dessert', tags: [] },
  'Grilled Chicken Bowl': { cuisine: 'Healthy', course: 'main', tags: ['light', 'healthy'] },
  'Millet Khichdi': { cuisine: 'Healthy', course: 'main', tags: ['light', 'healthy'] },
  'Paneer Tikka Salad': { cuisine: 'Healthy', course: 'main', tags: ['light', 'healthy'] },
  'Quinoa Salad': { cuisine: 'Healthy', course: 'main', tags: ['light', 'healthy'] },
  'Sprouts Chaat': { cuisine: 'Healthy', course: 'snack', tags: ['light', 'healthy'] },
  'Aloo Paratha': { cuisine: 'North Indian', course: 'main', tags: ['bread'] },
  'Butter Chicken': { cuisine: 'North Indian', course: 'main', tags: ['curry'] },
  'Chole Bhature': { cuisine: 'North Indian', course: 'main', tags: ['fried'] },
  'Dal Makhani': { cuisine: 'North Indian', course: 'main', tags: ['curry'] },
  'Jeera Rice': { cuisine: 'North Indian', course: 'side', tags: ['rice', 'light'] },
  'Kadai Paneer': { cuisine: 'North Indian', course: 'main', tags: ['curry'] },
  'Paneer Butter Masala': { cuisine: 'North Indian', course: 'main', tags: ['curry'] },
  'Rogan Josh': { cuisine: 'North Indian', course: 'main', tags: ['curry'] },
  'Crab Masala': { cuisine: 'Seafood', course: 'main', tags: ['curry'] },
  'Fish Fry': { cuisine: 'Seafood', course: 'main', tags: ['fried'], inferred: ['fish'] },
  'Prawn Curry': { cuisine: 'Seafood', course: 'main', tags: ['curry'] },
  'Veg Thali (Coastal)': { cuisine: 'Seafood', course: 'main', tags: ['thali'] },
  'Chettinad Chicken': { cuisine: 'South Indian', course: 'main', tags: ['curry'] },
  'Idli Sambar': { cuisine: 'South Indian', course: 'breakfast', tags: ['light'] },
  'Lemon Rice': { cuisine: 'South Indian', course: 'main', tags: ['rice', 'light'] },
  'Masala Dosa': { cuisine: 'South Indian', course: 'breakfast', tags: [] },
  'Medu Vada': { cuisine: 'South Indian', course: 'breakfast', tags: ['fried'] },
  'Mysore Masala Dosa': { cuisine: 'South Indian', course: 'breakfast', tags: [] },
  'Rava Upma': { cuisine: 'South Indian', course: 'breakfast', tags: ['light'] },
  'Bhel Puri': { cuisine: 'Street Food', course: 'snack', tags: [], inferred: ['gluten'] },
  'Chicken Kathi Roll': { cuisine: 'Street Food', course: 'main', tags: ['wrap'] },
  Dabeli: { cuisine: 'Street Food', course: 'snack', tags: [] },
  'Pani Puri': { cuisine: 'Street Food', course: 'snack', tags: [] },
  'Pav Bhaji': { cuisine: 'Street Food', course: 'main', tags: [] },
  'Vada Pav': { cuisine: 'Street Food', course: 'snack', tags: ['fried'] },
};
/** "Paneer Biryani (Large)" → base "Paneer Biryani", variant "Large". "(Coastal)" is not a variant. */
export function splitDishName(name: string): { baseName: string; variant: Variant | null } {
  const variant = VARIANTS.find((v) => name.endsWith(` (${v})`)) ?? null;
  return { baseName: variant ? name.slice(0, -(variant.length + 3)) : name, variant };
}

export interface EnrichedDish {
  baseName: string;
  variant: Variant | null;
  course: Course;
  tags: string[];
  inferredAllergens: Allergen[];
  effectiveAllergens: Allergen[];
}

export function enrichDish(name: string, declaredAllergens: readonly Allergen[]): EnrichedDish {
  const { baseName, variant } = splitDishName(name);
  const base = BASE_DISHES[baseName];
  if (!base) throw new Error(`No enrichment entry for dish: ${name}`);
  const inferredAllergens = [...(base.inferred ?? [])];
  return {
    baseName,
    variant,
    course: base.course,
    tags: [...base.tags],
    inferredAllergens,
    effectiveAllergens: uniqueAllergens(declaredAllergens, inferredAllergens),
  };
}

/** Share of a menu containing each allergen, used only for shared-kitchen warnings. */
export function allergenExposure(
  menu: readonly { effectiveAllergens: readonly Allergen[] }[],
): Partial<Record<Allergen, number>> {
  const present = uniqueAllergens(...menu.map((d) => d.effectiveAllergens));
  return Object.fromEntries(
    present.map((a) => [
      a,
      menu.filter((d) => d.effectiveAllergens.includes(a)).length / menu.length,
    ]),
  );
}
