import { romanize } from './lexicon/hindi';
import { cleanText, containsPhrase, stemmedWords } from './text';
import { ALLERGENS, type Allergen } from './types';

/**
 * Everyday words (English and Hinglish) for each allergen. A word that could mean more than one
 * allergen lists all of them: "nuts" blocks peanuts and tree nuts.
 */
const SYNONYMS: Record<string, readonly Allergen[]> = {
  peanut: ['peanut'],
  'peanut butter': ['peanut'],
  groundnut: ['peanut'],
  'ground nut': ['peanut'],
  moongphali: ['peanut'],
  mungfali: ['peanut'],
  moongfali: ['peanut'],
  mungphali: ['peanut'],
  'moong phali': ['peanut'],
  'mung phali': ['peanut'],
  shengdana: ['peanut'],
  singdana: ['peanut'],
  nut: ['peanut', 'tree_nut'],
  'dry fruit': ['tree_nut'],
  'tree nut': ['tree_nut'],
  treenut: ['tree_nut'],
  cashew: ['tree_nut'],
  'cashew nut': ['tree_nut'],
  cashewnut: ['tree_nut'],
  kaju: ['tree_nut'],
  almond: ['tree_nut'],
  badam: ['tree_nut'],
  pista: ['tree_nut'],
  pistachio: ['tree_nut'],
  walnut: ['tree_nut'],
  akhrot: ['tree_nut'],
  hazelnut: ['tree_nut'],
  pecan: ['tree_nut'],
  macadamia: ['tree_nut'],
  dairy: ['dairy'],
  milk: ['dairy'],
  doodh: ['dairy'],
  lactose: ['dairy'],
  paneer: ['dairy'],
  ghee: ['dairy'],
  butter: ['dairy'],
  cheese: ['dairy'],
  curd: ['dairy'],
  yogurt: ['dairy'],
  yoghurt: ['dairy'],
  dahi: ['dairy'],
  cream: ['dairy'],
  khoya: ['dairy'],
  mawa: ['dairy'],
  whey: ['dairy'],
  casein: ['dairy'],
  gluten: ['gluten'],
  wheat: ['gluten'],
  maida: ['gluten'],
  atta: ['gluten'],
  semolina: ['gluten'],
  barley: ['gluten'],
  rye: ['gluten'],
  celiac: ['gluten'],
  coeliac: ['gluten'],
  soy: ['soy'],
  soya: ['soy'],
  soybean: ['soy'],
  soyabean: ['soy'],
  'soya bean': ['soy'],
  'soy sauce': ['soy'],
  tofu: ['soy'],
  edamame: ['soy'],
  egg: ['egg'],
  anda: ['egg'],
  ande: ['egg'],
  mayonnaise: ['egg'],
  mayo: ['egg'],
  shellfish: ['shellfish'],
  'shell fish': ['shellfish'],
  crustacean: ['shellfish'],
  mollusc: ['shellfish'],
  mollusk: ['shellfish'],
  prawn: ['shellfish'],
  shrimp: ['shellfish'],
  crab: ['shellfish'],
  lobster: ['shellfish'],
  jhinga: ['shellfish'],
  kekda: ['shellfish'],
  squid: ['shellfish'],
  calamari: ['shellfish'],
  oyster: ['shellfish'],
  clam: ['shellfish'],
  mussel: ['shellfish'],
  scallop: ['shellfish'],
  seafood: ['shellfish', 'fish'],
  fish: ['fish'],
  machli: ['fish'],
  machhli: ['fish'],
  salmon: ['fish'],
  tuna: ['fish'],
  sesame: ['sesame'],
  til: ['sesame'],
  mustard: ['mustard'],
  rai: ['mustard'],
  sarson: ['mustard'],
};

const key = (term: string) => stemmedWords(term).join(' ');
const BY_KEY = new Map(Object.entries(SYNONYMS).map(([term, found]) => [key(term), found]));

/** Every phrase that names an allergen, for the request parser. */
export const ALLERGEN_TERMS: readonly string[] = Object.keys(SYNONYMS);

export interface AllergenSelection {
  allergens: Allergen[];
  /** Terms we don't recognize, matched against dish names instead. */
  customTerms: string[];
}

/** Puts allergens in canonical order without duplicates. */
export function uniqueAllergens(...lists: (readonly Allergen[])[]): Allergen[] {
  const all = new Set(lists.flat());
  return ALLERGENS.filter((a) => all.has(a));
}

/** Turns words such as "nuts" or "tree_nut" into canonical allergens. Never drops a term. */
export function parseAllergens(terms: readonly string[]): AllergenSelection {
  const found: Allergen[] = [];
  const custom = new Map<string, string>();
  for (const term of terms) {
    const text = romanize(cleanText(term.replaceAll('_', ' '))).toLowerCase();
    const normalized = key(text);
    if (normalized === '') continue;
    const known = BY_KEY.get(normalized);
    if (known) {
      found.push(...known);
      continue;
    }
    // "dairy products", "peanuts and cashews": also block every allergen the phrase mentions.
    for (const [phrase, allergens] of BY_KEY)
      if (` ${normalized} `.includes(` ${phrase} `)) found.push(...allergens);
    custom.set(normalized, text);
  }
  return { allergens: uniqueAllergens(found), customTerms: [...custom.values()] };
}

/** Why a dish is unsafe: matching allergens, plus custom terms found in its name. Empty means safe. */
export function allergenConflicts(
  dish: { name: string; effectiveAllergens: readonly Allergen[] },
  avoid: AllergenSelection,
): string[] {
  return [
    ...avoid.allergens.filter((a) => dish.effectiveAllergens.includes(a)),
    ...avoid.customTerms.filter((term) => containsPhrase(dish.name, term)),
  ];
}
