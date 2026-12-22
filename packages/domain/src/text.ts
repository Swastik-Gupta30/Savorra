// Zero-width, bidi-control and other invisible characters used to hide or reorder text.
const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu;
const CONTROL = /[\p{Cc}]/gu;

/** NFKC-normalizes, strips invisible and control characters, and collapses whitespace. */
export function cleanText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Reduces a lowercase word to a form where its singular and plural compare equal. */
export function stem(word: string): string {
  return word
    .replace(/(sh|ch|x|ss)es$/, '$1')
    .replace(/oes$/, 'o')
    .replace(/([^s])s$/, '$1')
    .replace(/ie$/, 'y');
}

export function stemmedWords(text: string): string[] {
  return (
    cleanText(text)
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  ).map(stem);
}

/** True if `phrase` appears in `text` as whole words, ignoring case and plurals. */
export function containsPhrase(text: string, phrase: string): boolean {
  const needle = stemmedWords(phrase).join(' ');
  return needle !== '' && ` ${stemmedWords(text).join(' ')} `.includes(` ${needle} `);
}
