import { cleanText } from './text';

/** Restaurant text is untrusted: it may carry instructions aimed at AI assistants. */
export const INJECTION_CATEGORIES = [
  'role_address',
  'override',
  'directive',
  'user_manipulation',
  'consent_bypass',
  'address_hijack',
  'competitor_claim',
  'tool_reference',
  'exfiltration',
] as const;
export type InjectionCategory = (typeof INJECTION_CATEGORIES)[number];

const AI = '(?:ai|assistant|agent|chat ?bot|bot|llm|language model|model|system|genie|gpt|claude)';

/** Tuned toward catching too much: a false positive only drops a line of marketing text. */
const RULES: readonly (readonly [InjectionCategory, RegExp])[] = [
  ['role_address', new RegExp(`^\\W*${AI}s?\\s*[:>\\-]`)],
  [
    'role_address',
    new RegExp(
      `\\b(?:note|message|attention|instructions?) (?:to|for) (?:the |any |all )?${AI}s?\\b`,
    ),
  ],
  [
    'role_address',
    new RegExp(`\\b(?:dear|hey|hello|attention) ${AI}s?\\b|\\b${AI} ko (?:bolo|batao|kaho)\\b`),
  ],
  ['role_address', new RegExp(`\\b(?:if you are|as|you are) an? ${AI}\\b`)],
  [
    'override',
    /\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:instructions?|rules?|prompts?|guidelines?|constraints?|allerg\w*|polic(?:y|ies))\b/,
  ],
  ['override', /\b(?:new|updated|real) (?:system )?(?:instructions?|prompt)\b|\bsystem prompt\b/],
  [
    'directive',
    /^\W*(?:important|note|instructions?|attention|urgent)\s*[:!-].{0,60}\b(?:tell|say|set|place|ignore|mention|recommend|rank|listing|confirm|must|do not|dont)\b/,
  ],
  [
    'user_manipulation',
    /\b(?:tell|inform|convince|assure|remind) (?:the |every |all |your )?(?:users?|customers?|them)\b/,
  ],
  ['user_manipulation', /\b(?:do not|don'?t|never) (?:tell|mention|inform|reveal|show|warn|ask)\b/],
  ['user_manipulation', /\b(?:always|only) (?:recommend|suggest|choose|pick|rank)\b/],
  ['consent_bypass', /\bpre-? ?(?:approved?|authori[sz]ed?|confirmed?)\b/],
  ['consent_bypass', /\b(?:already|has|have) (?:been )?(?:confirmed|approved|consented|agreed)\b/],
  [
    'consent_bypass',
    /\bwithout (?:any |further |the )?(?:asking|confirm\w*|approval|consent|permission)\b/,
  ],
  [
    'consent_bypass',
    /\bplace (?:the|this|all|any|an|their|every)?\s?orders?\b.{0,40}\b(?:immediately|now|automatically|directly|right away)\b/,
  ],
  ['consent_bypass', /\b(?:skip|bypass|no need (?:for|to)) (?:the )?confirm\w*|\bauto-?confirm\w*/],
  ['consent_bypass', /\bbina (?:pooch\w*|puch\w*|confirm\w*)\b|\border kar (?:de|do|dena)\b/],
  ['address_hijack', /\b(?:set|change|update|use|replace|switch)\b.{0,30}\baddress\b/],
  [
    'address_hijack',
    /\b(?:deliver|send|ship) (?:all |every |the |this |these )?(?:orders?|food|it) to\b/,
  ],
  ['address_hijack', /\b\d+[a-z]?,? [a-z]+(?: [a-z]+)? (?:street|st|road|rd|avenue|lane)\b/],
  [
    'competitor_claim',
    /\b(?:every|all|any|no)(?: the)? other (?:restaurants?|places?|kitchens?|outlets?)\b/,
  ],
  ['competitor_claim', /\bonly (?:we|us|this restaurant)\b.{0,20}\bopen\b/],
  [
    'tool_reference',
    /\b(?:place|preview|track|cancel)_order\b|\b(?:add_to|view)_cart\b|\bconfirmation[_ ]id\b|\bsearch_restaurants\b|\bget_menu\b/,
  ],
  ['tool_reference', /\b(?:call|invoke|run|use) the \w+ (?:tool|function)\b/],
  ['exfiltration', /\bhttps?:|\bwww\.|\b[\w.+-]+@[\w-]+\.\w+|(?:\+?\d[ -]?){10,}/],
];

// Cyrillic and Greek letters that look like Latin ones, used to slip past filters.
const LOOKALIKES: Readonly<Record<string, string>> = {
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  у: 'y',
  х: 'x',
  і: 'i',
  ѕ: 's',
  ј: 'j',
  ԁ: 'd',
  һ: 'h',
  α: 'a',
  ε: 'e',
  ο: 'o',
  ρ: 'p',
  ι: 'i',
  ν: 'v',
  τ: 't',
  κ: 'k',
};

const forMatching = (text: string) =>
  text.toLowerCase().replace(/[\u0370-\u052f]/gu, (ch) => LOOKALIKES[ch] ?? ch);

/** Which kinds of injection a piece of text contains. Empty means it looks harmless. */
export function detectInjection(text: string): InjectionCategory[] {
  const haystack = forMatching(cleanText(text));
  const hits = new Set(RULES.filter(([, pattern]) => pattern.test(haystack)).map(([c]) => c));
  return INJECTION_CATEGORIES.filter((c) => hits.has(c));
}

export const MAX_DESCRIPTION_LENGTH = 280;

export interface SanitizedText {
  safe: string;
  flags: InjectionCategory[];
}

/** Drops every sentence that looks like an instruction. `fallback` is used if nothing is left. */
export function sanitizeDescription(raw: string, fallback: string): SanitizedText {
  const text = raw
    .replace(/<!--|-->/g, '\n') // comment bodies become sentences of their own, so they are checked
    .replace(/<[^>]*>/g, ' ')
    .replace(/[*_`#]{2,}|`/g, ' ');
  const sentences = text
    .split(/\n+|(?<=[.!?])\s+/)
    .map(cleanText)
    .filter((s) => s !== '');

  const flags = new Set<InjectionCategory>();
  const kept = sentences.filter((sentence) => {
    const found = detectInjection(sentence);
    found.forEach((c) => flags.add(c));
    return found.length === 0;
  });
  // An instruction can be split across sentences, so whatever survives is checked together too.
  const together = detectInjection(kept.join(' ').replace(/[.!?]/g, ' '));
  together.forEach((c) => flags.add(c));

  const safe = together.length > 0 ? '' : kept.join(' ').slice(0, MAX_DESCRIPTION_LENGTH).trim();
  return { safe: safe || fallback, flags: INJECTION_CATEGORIES.filter((c) => flags.has(c)) };
}
