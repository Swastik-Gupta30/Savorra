// Characters that hide or reorder text: zero-width, bidi controls, blank fillers, variation
// selectors, and the invisible "tag" letters that can carry a whole message to an AI unseen.
const INVISIBLE =
  /\p{Cf}|\u034f|[\u115f\u1160]|[\u17b4\u17b5]|[\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu;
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
    .replace(/(?:ie|y)$/, 'i'); // chilly, chillies and chilli all match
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
