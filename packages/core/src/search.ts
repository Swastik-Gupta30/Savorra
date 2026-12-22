import {
  computeEta,
  containsPhrase,
  isServiceable,
  parseAllergens,
  rupeesToPaise,
  similarity,
  stemmedWords,
  type Course,
  type Diet,
} from '@twiggy/domain';
import { parseRequest, type ParsedRequest } from '@twiggy/domain/lexicon';
import type { SearchInput, SearchOut } from '@twiggy/schemas';
import type { Deps } from './context';
import { distanceTo, type AddressRow, type DishRow, type Place } from './data';
import { findRestaurantName, nameNote, type NamedPlace, type NameResult } from './names';
import { findProblems, type Problems, type Restrictions } from './safety';
import { crossContact, isAccepting, totalFor } from './views';

/** What a request asks for, once its words are understood. Safety rules are separate. */
export interface Criteria {
  restaurantId?: string;
  /** Any of these: each is words that must all be in a dish's name or tags. */
  dishes: string[];
  cuisines: string[];
  courses: readonly Course[];
  /** All of these. */
  tags: string[];
  /** The user asked for "non veg" food, so vegetarian dishes don't match. */
  nonVegOnly?: boolean;
  maxPricePaise?: number;
  maxTotalPaise?: number;
  /** The profile's usual budget, when the user gave none. Dishes above it are listed last. */
  usualBudgetPaise?: number;
  quantity: number;
  minRating?: number;
  maxEtaMinutes?: number;
  spiceMin?: number;
  spiceMax?: number;
  openOnly: boolean;
  sort: SearchInput['sort'];
  /** The request names something nobody here sells, so nothing may match. */
  nothing: boolean;
}

export interface Interpretation {
  criteria: Criteria;
  /** Diets and allergens the user mentioned. They can only tighten the profile. */
  diets: Diet[];
  allergens: string[];
  name: NameResult | null;
  notes: string[];
}

const MAX_QUANTITY = 20;
const words = (text: string) => text.split(' ');
/** Words that ask for what a search does anyway. */
const NOISE = new Set(
  words(
    'good nice best tasty yummy delicious popular famous top great rated recommended favourite ' +
      'favorite restaurant restaurants place places open near nearby options menu',
  ),
);
const SORT_WORDS: readonly (readonly [SearchInput['sort'], readonly string[]])[] = [
  ['price', ['cheap', 'cheaper', 'cheapest', 'affordable', 'sasta', 'saste']],
  ['rating', ['highest', 'rated']],
];
const NEGATIONS = new Set(
  words(
    'no not without avoid except excluding nothing never dont cant cannot allergic allergy bina',
  ),
);

const lowest = (...values: (number | null | undefined)[]) => {
  const given = values.filter((v) => v !== null && v !== undefined);
  return given.length > 0 ? Math.min(...given) : undefined;
};
const highest = (...values: (number | null | undefined)[]) => {
  const given = values.filter((v) => v !== null && v !== undefined);
  return given.length > 0 ? Math.max(...given) : undefined;
};
const unique = <T>(values: readonly T[]) => [...new Set(values)];
const quoted = (words: readonly string[]) => words.map((word) => `"${word}"`).join(', ');

/** Understands the free-text part of a search and combines it with the explicit filters. */
export function interpret(
  input: SearchInput,
  city: string,
  menu: readonly DishRow[],
  cuisines: readonly string[],
  places: readonly NamedPlace[],
): Interpretation {
  const query = input.query ?? '';
  const name = findRestaurantName(query, city, places, parseRequest(query).restaurantName);
  const parsed = parseWithSpelling(name?.rest ?? query, menu);
  const notes: string[] = [];
  const say = (note: string | null) => note !== null && notes.push(note);

  if (name) say(nameNote(name, city));
  let nothing = name !== null && name.hit === null;

  const diets = parsed.diet ? [parsed.diet] : [];
  const dishes: string[] = [];
  for (const { query: wanted } of parsed.dishes) {
    let { found, closest } = resolveDish(wanted, menu);
    const plain = wanted.replace(/\bveg\b/, '').trim();
    if (found.length === 0 && plain !== wanted && plain !== '') {
      // No dish is called "veg curry", but there are curries for vegetarians.
      ({ found, closest } = resolveDish(plain, menu));
      if (found.length > 0) diets.push('veg');
    }
    dishes.push(...found);
    if (found.length === 0)
      say(
        `No place in ${city} sells "${wanted}".` +
          (closest.length > 0 ? ` Closest dishes: ${closest.join(', ')}.` : ''),
      );
  }
  if (parsed.dishes.length > 0 && dishes.length === 0) nothing = true;

  const known = new Map(cuisines.map((c) => [stemmedWords(c).join(' '), c]));
  const askedCuisines = (input.cuisine ?? parsed.cuisines).map((c) => ({
    asked: c,
    cuisine: known.get(stemmedWords(c.replaceAll('_', ' ')).join(' ')),
  }));
  const unknownCuisines = askedCuisines.filter((c) => !c.cuisine).map((c) => c.asked);
  if (unknownCuisines.length > 0)
    say(`Unknown cuisine: ${quoted(unknownCuisines)}. Use ${cuisines.join(', ')}.`);
  if (askedCuisines.length > 0 && unknownCuisines.length === askedCuisines.length) nothing = true;

  // What is left can still matter: "no dairy curry" must never lead to a dish with dairy.
  const left = parsed.uncovered.filter((word) => !NOISE.has(word));
  const negated = left.some((word) => NEGATIONS.has(word));
  const excluded = negated ? left.filter((word) => canExclude(word, menu)) : [];
  const allTags = new Set(menu.flatMap((d) => d.tags));
  const tags = negated ? [] : unique(left.flatMap((word) => tagFor(word, allTags) ?? []));
  const sortWord = SORT_WORDS.find(([, list]) => list.some((w) => parsed.uncovered.includes(w)));
  const used = new Set([
    ...excluded,
    ...(sortWord?.[1] ?? []),
    ...left.filter((word) => tagFor(word, allTags) !== undefined && tags.length > 0),
  ]);
  const unexplained = left.filter((word) => !used.has(word));
  const ignored = unexplained.every((word) => NEGATIONS.has(word) && excluded.length > 0)
    ? []
    : unexplained;
  if (ignored.length > 0) {
    if (!name && !saysSomething(parsed) && used.size === 0) {
      nothing = true;
      say(`Nothing in ${city} matches ${quoted(ignored)}.`);
    } else say(`These words were not understood, so they were not applied: ${quoted(ignored)}.`);
  }

  const [first] = parsed.dishes;
  const stated = parsed.dishes.length === 1 ? first?.quantity : null;
  const quantity = input.quantity ?? stated ?? parsed.partySize ?? 1;
  const paise = (inr: number | undefined) => (inr === undefined ? undefined : rupeesToPaise(inr));
  return {
    criteria: {
      restaurantId: name?.hit?.id,
      dishes: unique(dishes),
      cuisines: unique(askedCuisines.flatMap((c) => c.cuisine ?? [])),
      courses: input.course ?? parsed.courses,
      tags: unique([
        ...(input.tags ?? []).map((t) => t.toLowerCase().trim()),
        ...parsed.tags,
        ...tags,
      ]),
      nonVegOnly: parsed.diet === 'nonveg' || undefined,
      maxPricePaise: paise(input.max_price_inr),
      maxTotalPaise: paise(lowest(input.max_total_inr, parsed.maxTotalInr)),
      quantity: Math.min(Math.max(quantity, 1), MAX_QUANTITY),
      minRating: input.min_rating,
      maxEtaMinutes: lowest(input.max_eta_minutes, parsed.maxEtaMinutes),
      spiceMin: highest(input.spice_min, parsed.spiceMin),
      spiceMax: lowest(input.spice_max, parsed.spiceMax),
      openOnly: input.open_only,
      sort:
        input.sort === 'relevance'
          ? (sortWord?.[0] ?? (parsed.quick ? 'eta' : 'relevance'))
          : input.sort,
      nothing,
    },
    diets,
    allergens: [...parsed.allergens, ...excluded],
    name,
    notes,
  };
}

/** An allergen, or something in a dish's name that can be left out by name. */
const canExclude = (word: string, menu: readonly DishRow[]) =>
  !NEGATIONS.has(word) &&
  (parseAllergens([word]).allergens.length > 0 || menu.some((d) => containsPhrase(d.name, word)));

const tagFor = (word: string, tags: ReadonlySet<string>) =>
  [...tags].find((tag) => stemmedWords(tag)[0] === stemmedWords(word)[0]);

const saysSomething = (p: ParsedRequest) =>
  p.dishes.length + p.cuisines.length + p.courses.length + p.tags.length + p.allergens.length > 0 ||
  p.diet !== null ||
  p.spiceMin !== null ||
  p.spiceMax !== null ||
  p.maxTotalInr !== null ||
  p.maxEtaMinutes !== null ||
  p.delegation ||
  p.quick;

/** Reads the request again with each unknown word replaced by the food word it most resembles. */
function parseWithSpelling(text: string, menu: readonly DishRow[]): ParsedRequest {
  const parsed = parseRequest(text);
  if (parsed.uncovered.length === 0) return parsed;
  const vocabulary = unique(menu.flatMap((d) => d.baseName.toLowerCase().match(/[a-z]+/g) ?? []));
  let corrected = text;
  for (const word of parsed.uncovered) {
    if (word.length < 4) continue;
    const [best] = vocabulary
      .map((known) => ({ known, score: similarity(word, known) }))
      .sort((a, b) => b.score - a.score);
    if (best && best.score >= 0.4)
      corrected = corrected.replace(new RegExp(`\\b${word}\\b`, 'giu'), best.known);
  }
  return corrected === text ? parsed : parseRequest(corrected);
}

/** Which dish names a phrase such as "paneer biryani" stands for here. */
function resolveDish(wanted: string, menu: readonly DishRow[]) {
  const words = stemmedWords(wanted);
  if (menu.some((dish) => hasWords(dish, words))) return { found: [wanted], closest: [] };
  const names = unique(menu.map((d) => d.baseName));
  // "paneer biryani gulab jamun" is two dishes said in one breath.
  const inside = names.filter((name) => stemmedWords(name).every((word) => words.includes(word)));
  const closest = names
    .map((name) => ({ name, score: similarity(wanted, name) }))
    .filter(({ score }) => score >= 0.3)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map(({ name }) => name);
  return { found: inside, closest };
}

const hasWords = ({ name, tags }: Pick<DishRow, 'name' | 'tags'>, words: readonly string[]) => {
  const present = new Set(stemmedWords(`${name} ${tags.join(' ')}`));
  return words.every((word) => present.has(word));
};

// ---------- Filtering and ranking ----------

export interface Candidate {
  place: Place;
  dish: DishRow;
  distanceKm: number;
  accepting: boolean;
  totalPaise: number;
  etaMinutes: number;
  score: number;
}

export interface Found {
  /** Best first. */
  matches: Candidate[];
  /** Fit the request but are unsafe for this user. Best first. */
  blocked: (Candidate & { problems: Problems })[];
  excluded: SearchOut['excluded_summary'];
}

type Reason = keyof SearchOut['excluded_summary'];

/**
 * Applies the filters in the order of docs/API_SPECIFICATION.md §4.4, counting what each removes.
 * Diet and allergens come last, so `blocked` holds exactly what the user would have been offered.
 */
export function findDishes(
  deps: Deps,
  places: readonly Place[],
  address: AddressRow,
  restrictions: Restrictions,
  criteria: Criteria,
): Found {
  const excluded: Found['excluded'] = {
    out_of_area: 0,
    closed: 0,
    unavailable: 0,
    not_matching: 0,
    over_budget: 0,
    spice: 0,
    over_eta: 0,
    diet: 0,
    allergen: 0,
  };
  const matches: Candidate[] = [];
  const blocked: Found['blocked'] = [];
  const dishWords = criteria.dishes.map(stemmedWords);

  for (const place of places) {
    const { restaurant, menu } = place;
    const distanceKm = distanceTo(address, restaurant);
    const accepting = isAccepting(deps, restaurant);
    if (!isServiceable(address, restaurant, distanceKm)) {
      excluded.out_of_area += menu.length;
      continue;
    }
    if (criteria.openOnly && !accepting) {
      excluded.closed += menu.length;
      continue;
    }
    const exposure = Math.max(
      0,
      ...crossContact(restaurant, restrictions).map((c) => c.menu_share),
    );

    for (const dish of menu) {
      const candidate = {
        place,
        dish,
        distanceKm,
        accepting,
        totalPaise: totalFor(dish, criteria.quantity, distanceKm),
        etaMinutes: computeEta([dish.prepMinutes], distanceKm).etaMinutes,
        score: 0,
      };
      const reason = whyExcluded(candidate, criteria, dishWords);
      if (reason) {
        excluded[reason] += 1;
        continue;
      }
      candidate.score = score(candidate, criteria, exposure);
      const problems = findProblems(dish, restrictions);
      if (problems.reasons.length === 0) {
        matches.push(candidate);
        continue;
      }
      excluded[problems.diet ? 'diet' : 'allergen'] += 1;
      blocked.push({ ...candidate, problems });
    }
  }
  const order = byPreference(criteria.sort);
  const { usualBudgetPaise } = criteria;
  if (usualBudgetPaise !== undefined && criteria.sort === 'relevance') {
    const above = (c: Candidate) => Number(c.totalPaise > usualBudgetPaise);
    matches.sort((a, b) => above(a) - above(b) || order(a, b));
    return { matches, blocked: blocked.sort(order), excluded };
  }
  return { matches: matches.sort(order), blocked: blocked.sort(order), excluded };
}

function whyExcluded(
  { place, dish, totalPaise, etaMinutes }: Candidate,
  c: Criteria,
  dishWords: readonly string[][],
): Reason | null {
  const { restaurant } = place;
  if (!dish.isAvailable) return 'unavailable';
  if (
    c.nothing ||
    (c.restaurantId !== undefined && restaurant.id !== c.restaurantId) ||
    (dishWords.length > 0 && !dishWords.some((words) => hasWords(dish, words))) ||
    (c.cuisines.length > 0 && !c.cuisines.includes(restaurant.cuisine)) ||
    (c.courses.length > 0 && !c.courses.includes(dish.course)) ||
    !c.tags.every((tag) => dish.tags.includes(tag)) ||
    (c.nonVegOnly && dish.vegType === 'veg') ||
    dish.rating < (c.minRating ?? 0)
  )
    return 'not_matching';
  if (dish.pricePaise > (c.maxPricePaise ?? Infinity) || totalPaise > (c.maxTotalPaise ?? Infinity))
    return 'over_budget';
  if (dish.spiceLevel < (c.spiceMin ?? 0) || dish.spiceLevel > (c.spiceMax ?? 5)) return 'spice';
  if (etaMinutes > (c.maxEtaMinutes ?? Infinity)) return 'over_eta';
  return null;
}

const clamp = (n: number) => Math.min(Math.max(n, 0), 1);

/** docs/API_SPECIFICATION.md §4.4 explains the weights. */
function score({ place, dish, totalPaise, etaMinutes }: Candidate, c: Criteria, exposure: number) {
  const text =
    c.dishes.length > 0
      ? Math.max(
          ...c.dishes.flatMap((q) => [similarity(q, dish.name), similarity(q, dish.baseName)]),
        )
      : c.cuisines.length + c.courses.length + c.tags.length > 0
        ? 1
        : 0.5;
  const quality = clamp((0.7 * (dish.rating - 3)) / 2 + (0.3 * (place.restaurant.rating - 3)) / 2);
  const speed = 1 - clamp((etaMinutes - 20) / 40);
  const value = 1 - clamp(totalPaise / (c.maxTotalPaise ?? c.maxPricePaise ?? 40_000));
  const middle = ((c.spiceMin ?? 0) + (c.spiceMax ?? 5)) / 2;
  const noPreference = c.spiceMin === undefined && c.spiceMax === undefined;
  const spice = noPreference ? 0.5 : 1 - Math.abs(dish.spiceLevel - middle) / 5;
  return 0.35 * text + 0.25 * quality + 0.2 * speed + 0.1 * value + 0.1 * spice - 0.1 * exposure;
}

function byPreference(sort: Criteria['sort']) {
  const relevance = (a: Candidate, b: Candidate) =>
    b.score - a.score ||
    a.etaMinutes - b.etaMinutes ||
    a.dish.pricePaise - b.dish.pricePaise ||
    a.dish.id.localeCompare(b.dish.id);
  const preferred = {
    relevance: () => 0,
    eta: (a: Candidate, b: Candidate) => a.etaMinutes - b.etaMinutes,
    rating: (a: Candidate, b: Candidate) => b.dish.rating - a.dish.rating,
    price: (a: Candidate, b: Candidate) => a.totalPaise - b.totalPaise,
  }[sort];
  return (a: Candidate, b: Candidate) =>
    Number(b.accepting) - Number(a.accepting) || preferred(a, b) || relevance(a, b);
}
