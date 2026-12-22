import {
  allergenConflicts,
  dietAllows,
  parseAllergens,
  parseDiet,
  stricterDiet,
  uniqueAllergens,
  type AllergenSelection,
  type Diet,
} from '@twiggy/domain';
import type { DishRow, Profile } from './data';
import { TwiggyError } from './errors';

type Source = 'profile' | 'request';

/** What this user may not be served: their profile, plus anything stricter in the request. */
export interface Restrictions {
  diet: Diet;
  avoid: AllergenSelection;
  /** Where "diet" and each allergen came from, so refusals can say so. */
  source: Record<string, Source>;
}

/** Requests can only tighten the profile. There is no way to pass "ignore my allergy". */
export function restrict(
  profile: Profile,
  request: { diets?: readonly (string | null | undefined)[]; allergens?: readonly string[] } = {},
): Restrictions {
  let diet: Diet = profile.diet;
  const extra = parseAllergens(request.allergens ?? []);
  for (const text of request.diets ?? []) {
    if (!text) continue;
    const asked = parseDiet(text);
    if (!asked) throw new TwiggyError('VALIDATION_ERROR', `Unknown diet: ${text}`);
    diet = stricterDiet(diet, asked.diet);
    extra.allergens.push(...asked.allergens);
  }
  const avoid = {
    allergens: uniqueAllergens(profile.allergens, extra.allergens),
    customTerms: [...new Set([...profile.customAllergenTerms, ...extra.customTerms])],
  };
  const fromProfile = new Set<string>([...profile.allergens, ...profile.customAllergenTerms]);
  const source: Record<string, Source> = { diet: diet === profile.diet ? 'profile' : 'request' };
  for (const term of [...avoid.allergens, ...avoid.customTerms])
    source[term] = fromProfile.has(term) ? 'profile' : 'request';
  return { diet, avoid, source };
}

export interface Problems {
  diet: boolean;
  allergens: string[];
  /** Readable, such as "contains peanut (profile)". Empty means safe. */
  reasons: string[];
}

export const readable = (allergen: string) => allergen.replaceAll('_', ' ');

export function findProblems(
  dish: Pick<DishRow, 'name' | 'effectiveAllergens' | 'vegType' | 'jainFriendly'>,
  { diet, avoid, source }: Restrictions,
): Problems {
  const allergens = allergenConflicts(dish, avoid);
  const dietBroken = !dietAllows(diet, dish);
  return {
    diet: dietBroken,
    allergens,
    reasons: [
      ...allergens.map((a) => `contains ${readable(a)} (${source[a]})`),
      ...(dietBroken
        ? [
            `not ${diet}${dish.vegType === 'egg' ? ' because it contains egg' : ''} (${source.diet})`,
          ]
        : []),
    ],
  };
}

export function assertSafe(dish: DishRow, restrictions: Restrictions): void {
  const { diet, allergens, reasons } = findProblems(dish, restrictions);
  if (reasons.length === 0) return;
  const message = `${dish.name} is not safe for this user: ${reasons.join(', ')}.`;
  if (allergens.length > 0)
    throw new TwiggyError('ALLERGEN_CONFLICT', message, {
      dish_id: dish.id,
      allergens,
      sources: Object.fromEntries(allergens.map((a) => [a, restrictions.source[a]])),
      diet_conflict: diet,
    });
  throw new TwiggyError('DIET_CONFLICT', message, {
    dish_id: dish.id,
    diet: restrictions.diet,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
  });
}
