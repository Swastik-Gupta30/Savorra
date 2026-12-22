import { cleanText, similarity } from '@twiggy/domain';
import type { SearchOut } from '@twiggy/schemas';

/** Just enough of a restaurant to recognize its name. */
export interface NamedPlace {
  id: string;
  name: string;
  city: string;
  accepting: boolean;
}

export type NameMatch = SearchOut['name_matches'][number];

export interface NameResult {
  /** The name as the user wrote it. */
  wanted: string;
  /** Set only for an exact or unambiguous match in the user's city. */
  hit: NamedPlace | null;
  matches: NameMatch[];
  /** The request without the restaurant name. */
  rest: string;
}

const MAX_CANDIDATES = 3;
const NOT_A_NAME = new Set(
  'a an the this that your my our from at of in any some to for'.split(' '),
);

const wordsOf = (text: string): string[] =>
  cleanText(text)
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
const isNumber = (word: string | undefined) => word !== undefined && /^\d+$/.test(word);

/** Splits "Spice House 7" into its words and its number. */
function split(name: string): { base: string[]; number: string | undefined } {
  const words = wordsOf(name);
  return isNumber(words.at(-1))
    ? { base: words.slice(0, -1), number: words.at(-1) }
    : { base: words, number: undefined };
}

/** Finds `words` in `text`, whatever punctuation is between them. */
const phrase = (words: readonly string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${words.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'iu');

/**
 * Recognizes a restaurant name in a request. Many names here differ only by number ("Spice
 * House 64", "Spice House 94"), so a near miss is never picked: it comes back as a candidate.
 */
export function findRestaurantName(
  query: string,
  city: string,
  places: readonly NamedPlace[],
  statedName: string | null,
): NameResult | null {
  const text = cleanText(query);
  const result = (words: readonly string[], hit: NamedPlace | null, matches: NameMatch[]) => {
    const found = phrase(words);
    return {
      wanted: found.exec(text)?.[0] ?? words.join(' '),
      hit,
      matches,
      rest: text.replace(found, ' '),
    };
  };
  const describe = (place: NamedPlace, wanted: string, exact: boolean): NameMatch => ({
    restaurant_id: place.id,
    name: place.name,
    city: place.city,
    similarity: exact ? 1 : Number(similarity(wanted, place.name).toFixed(2)),
    exact,
    orderable: place.city === city && place.accepting,
    ...(place.city !== city ? { reason: 'other city' } : !place.accepting && { reason: 'closed' }),
  });

  const byId = places.find((p) => phrase([p.id]).test(text));
  if (byId?.city === city) return result([byId.id], byId, [describe(byId, byId.name, true)]);

  const exact = places.filter((p) => phrase(wordsOf(p.name)).test(text));
  const local = exact.find((p) => p.city === city);
  if (local) return result(wordsOf(local.name), local, [describe(local, local.name, true)]);

  const wanted = exact[0] ? wordsOf(exact[0].name) : nameLikeWords(text, places, statedName);
  if (!wanted) return null;

  const { base, number } = split(wanted.join(' '));
  const here = places.filter((p) => p.city === city);
  const sameBase = here.filter((p) => split(p.name).base.join(' ') === base.join(' '));
  const [only] = sameBase;
  if (only && sameBase.length === 1 && number === undefined)
    return result(wanted, only, [describe(only, only.name, true)]);

  const candidates = here
    .map((place) => {
      const name = split(place.name);
      return {
        match: describe(place, wanted.join(' '), false),
        sameNumber: number !== undefined && name.number === number,
        shared: base.filter((word) => name.base.includes(word)).length,
      };
    })
    .filter((c) => c.sameNumber || c.shared > 0 || c.match.similarity >= 0.2)
    .sort(
      (a, b) =>
        Number(b.sameNumber) - Number(a.sameNumber) ||
        b.shared - a.shared ||
        b.match.similarity - a.match.similarity ||
        a.match.restaurant_id.localeCompare(b.match.restaurant_id),
    )
    .slice(0, MAX_CANDIDATES)
    .map((c) => c.match);
  const elsewhere = exact.map((p) => describe(p, p.name, true));
  return result(wanted, null, [...elsewhere, ...candidates]);
}

/** Words shaped like a name here: "<word> House 7", or whatever followed "from". */
function nameLikeWords(
  text: string,
  places: readonly NamedPlace[],
  statedName: string | null,
): string[] | null {
  const endings = new Set(places.map((p) => split(p.name).base.at(-1)));
  const words = wordsOf(text);
  const end = words.findIndex(
    (word, i) => i > 0 && endings.has(word) && !NOT_A_NAME.has(words[i - 1] ?? ''),
  );
  if (end > 0) return words.slice(end - 1, isNumber(words[end + 1]) ? end + 2 : end + 1);
  const stated = wordsOf(statedName ?? '');
  return stated.length > 0 ? stated : null;
}

/** Tells the assistant to ask, and which places the user may have meant. */
export function nameNote({ wanted, hit, matches }: NameResult, city: string): string | null {
  if (hit) return hit.accepting ? null : `${hit.name} is closed right now.`;
  const list = matches
    .filter((m) => m.city === city)
    .map((m) => `${m.name} (${m.restaurant_id}${m.reason ? `, ${m.reason}` : ''})`);
  const elsewhere = matches.find((m) => m.city !== city);
  return [
    elsewhere
      ? `${elsewhere.name} is in ${elsewhere.city} and does not deliver to ${city}.`
      : `No restaurant is named "${wanted}" in ${city}.`,
    ...(list.length > 0 ? [`Closest: ${list.join(', ')}. Ask the user which one they mean.`] : []),
  ].join(' ');
}
