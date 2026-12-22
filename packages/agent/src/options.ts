import { normalizeRequest, stemmedWords } from '@twiggy/domain/lexicon';
import type { Option } from './state';

/** Words around a choice that don't belong to its name. */
const AROUND = new Set(
  stemmedWords(
    'ok okay yes the a an i want will take have get me please from order one go with let us lets',
  ),
);

/** Which offered choice does a message name? Returns its number, or null if that isn't clear. */
export function matchOption(message: string, options: readonly Option[]): number | null {
  if (options.length === 0) return null;
  const said = normalizeRequest(message);
  const exact = options.find((o) =>
    [o.say, o.label].some((text) => normalizeRequest(text) === said),
  );
  if (exact) return exact.n;
  if (/^\d$/.test(said)) return options.find((o) => o.n === Number(said))?.n ?? null;

  const words = stemmedWords(said).filter((word) => !AROUND.has(word));
  if (words.length === 0) return null;
  const hits = options.filter((o) => {
    const name = new Set(stemmedWords(o.pick ? `${o.pick.name} ${o.pick.restaurant}` : o.label));
    return words.every((word) => name.has(word));
  });
  return hits.length === 1 ? (hits[0]?.n ?? null) : null;
}
