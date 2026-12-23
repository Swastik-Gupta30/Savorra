import { numberIn, type QuotaStore } from './gateway';

// Turns a recording into text with Groq's Whisper. The text goes back to the user, who reads it and
// sends it, or doesn't: a misheard allergy or yes must never act on its own.

export interface VoiceConfig {
  /** Without a key there is no voice, and typing still works. */
  groqApiKey: string | null;
  /**
   * There is no second model to fall back on. The smaller Whisper heard "moongfali se allergy hai"
   * as "moon police say allergy hai" (docs/EVAL_LOG.md).
   */
  model: string;
}

export interface Recording {
  data: Uint8Array<ArrayBuffer>;
  /** Such as `audio/webm;codecs=opus`. */
  type: string;
}

export type Heard = { text: string } | { problem: 'silence' | 'unclear' | 'unavailable' };

const URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const TIMEOUT_MS = 15_000;

/** What browsers record. Groq goes by the ending of the file's name. */
const ENDINGS: Readonly<Record<string, string>> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
};
const endingOf = (type: string) => ENDINGS[type.split(';')[0]?.trim().toLowerCase() ?? ''];
export const canHear = (type: string): boolean => endingOf(type) !== undefined;

/** Shows Whisper the vocabulary, and that Hinglish is wanted in Latin letters. */
const HINT =
  'Twiggy food order in Hinglish, in Latin letters: mujhe kuch teekha chahiye, 300 ke andar. ' +
  'Haan, kar do. Doodh nahi chalega. Moongfali se allergy hai. Do masala dosa, jaldi. ' +
  'Paneer butter masala, garlic naan, gulab jamun, biryani.';

/** Whisper makes up words for silence, but it also says how likely it is that nobody spoke. */
const NOBODY_SPOKE = 0.6;
/** Hindi can come back in Arabic script. The parser reads Latin and Devanagari. */
const OTHER_SCRIPT = /(?![\p{Script=Latin}\p{Script=Devanagari}])\p{L}/u;
const LONGEST = 1000;

interface Transcript {
  segments?: { text: string; no_speech_prob: number }[];
}

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
/** With nothing to go on, Whisper can also repeat its own hint. */
const isHint = (text: string) =>
  plain(text).split(' ').length > 4 && plain(HINT).includes(plain(text));

export function createVoice(
  { groqApiKey, model }: VoiceConfig,
  /** Tests pass their own, so that none of them calls Groq. */
  send: typeof fetch = fetch,
) {
  async function ask(
    { data, type }: Recording,
    quota: QuotaStore,
    language?: string,
  ): Promise<string | null> {
    if (!(await quota.take(model))) return null;
    const form = new FormData();
    form.set('file', new Blob([data], { type }), `recording.${endingOf(type)}`);
    form.set('model', model);
    form.set('prompt', HINT);
    form.set('temperature', '0');
    form.set('response_format', 'verbose_json');
    if (language) form.set('language', language);
    const res = await send(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${groqApiKey}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const headers = Object.fromEntries(res.headers);
    await quota.report(model, {
      requestsLeft: numberIn(headers, 'x-ratelimit-remaining-requests'),
      retryAfterSeconds: res.status === 429 ? (numberIn(headers, 'retry-after') ?? 60) : undefined,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { segments = [] } = (await res.json()) as Transcript;
    const text = segments
      .filter((s) => s.no_speech_prob < NOBODY_SPOKE)
      .map((s) => s.text.trim())
      .join(' ')
      .trim()
      .slice(0, LONGEST);
    return isHint(text) ? '' : text;
  }

  return {
    /** Never throws. The recording is neither saved nor logged, and neither are the words. */
    async hear(recording: Recording, quota: QuotaStore): Promise<Heard> {
      if (groqApiKey === null) return { problem: 'unavailable' };
      try {
        let text = await ask(recording, quota);
        if (text && OTHER_SCRIPT.test(text)) text = await ask(recording, quota, 'hi');
        if (text === null) return { problem: 'unavailable' };
        if (text === '') return { problem: 'silence' };
        return OTHER_SCRIPT.test(text) ? { problem: 'unclear' } : { text };
      } catch (error) {
        console.error('Voice failed:', (error as Error).message);
        return { problem: 'unavailable' };
      }
    },
  };
}

export type Voice = ReturnType<typeof createVoice>;
