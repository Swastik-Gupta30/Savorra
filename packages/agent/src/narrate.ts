import { generateText } from 'ai';
import type { Gateway } from './gateway';
import type { Outcome } from './turn';

const INSTRUCTIONS = `You are Genie, the food-ordering assistant of Twiggy, a delivery app in India. Rewrite DRAFT as a friendly chat reply to the customer.

- Sound like a helpful friend who knows food: react to what the customer said, then the suggestion and why it fits them. Warm and concrete, never salesy. No emoji and no headings.
- Use only the names and numbers in FACTS, exactly as written. Never add a price, a time, a dish, a restaurant, a taste or a claim about ingredients.
- Keep everything in must_mention, in your own words. Allergy notes matter most: repeat what they say, and never call a dish safe or unsafe yourself.
- Give the total once, and say that it includes GST and fees.
- You are suggesting food, and nothing is ordered yet. Never say or imply that an order was placed, that food is ready or that it is on its way. If FACTS has an order, end by asking the customer to confirm it.
- Keep numbered options as they are, each on its own line.
- Ask at most one question. At most 70 words, not counting the options.
- If language is hinglish, write Hinglish in Latin letters. Otherwise plain Indian English.`;

const CLAIMS_ORDERED =
  /\b(?:order(?:ed)?(?: is| has been| was|'s)? (?:placed|confirmed|complete)|(?:i've|i have|we've|have) (?:placed|ordered)|has been placed|on (?:its|the) way|successfully|(?:is|are) ready|order ho gaya|order kar diya)\b/i;

/** A verdict on safety. Only code may give one, because only code has checked. */
const SAFETY_CLAIMS =
  /\b(?:(?:un)?safe(?:ly|r|st|ty)?|suitable|risk\w*|harm\w+|danger\w*|[a-z]+-free)\b/g;

const numbersIn = (text: string): number[] =>
  (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replaceAll(',', '')));
const plain = (text: string) => text.toLowerCase().replaceAll(/[*_\s]+/g, ' ');

/**
 * What is wrong with this reply? Every number must come from the facts, nothing may sound like an
 * order was placed, what the user has to know must still be there, and a word such as "safe" needs
 * to be in our own draft. Null means it can be sent.
 */
export function problemWith(
  text: string,
  facts: object,
  mustSay: readonly string[] = [],
  draft = '',
): string | null {
  const known = new Set(numbersIn(JSON.stringify(facts)));
  const invented = numbersIn(text).find((n) => !known.has(n));
  const said = plain(text);
  const missing = mustSay.find((words) => !said.includes(plain(words)));
  const verdict = said.match(SAFETY_CLAIMS)?.find((word) => !plain(draft).includes(word));
  if (text === '') return 'empty';
  if (text.length > 900) return 'too long';
  if (invented !== undefined) return `the number ${invented} is not in the facts`;
  if (CLAIMS_ORDERED.test(text)) return 'it sounds like an order was placed';
  if (verdict) return `"${verdict}" is a safety claim of its own`;
  if ((text.match(/\?/g) ?? []).length > 2) return 'too many questions';
  return missing === undefined ? null : `"${missing}" is missing`;
}

/**
 * Lets a language model phrase a reply. It sees only facts prepared by code, never text written by a
 * restaurant, and its answer is checked before anyone sees it. Null means "use the template".
 */
export async function narrate(
  gateway: Gateway,
  { facts, mustSay, say: draft }: Outcome,
  language: string,
): Promise<string | null> {
  if (!facts) return null;
  const prompt = `FACTS ${JSON.stringify({ ...facts, language })}\n\nDRAFT ${JSON.stringify(draft)}`;
  const result = await gateway.run(
    'narrate',
    (model, abortSignal) =>
      generateText({
        model,
        abortSignal,
        maxRetries: 0,
        temperature: 0.4,
        maxOutputTokens: 500,
        reasoning: 'low',
        instructions: INSTRUCTIONS,
        prompt,
      }),
    ({ text }) => problemWith(text.trim(), { facts, draft }, mustSay, draft),
  );
  return result?.text.trim() ?? null;
}
