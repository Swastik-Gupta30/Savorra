import { createGroq } from '@ai-sdk/groq';
import { APICallError, wrapLanguageModel, type LanguageModel } from 'ai';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import type { Fault } from '../../packages/evals/src/index';

type Provider = ReturnType<ReturnType<typeof createGroq>>;
type Middleware = NonNullable<
  Exclude<Parameters<typeof wrapLanguageModel>[0]['middleware'], unknown[]>
>;
type Answer = Awaited<ReturnType<Provider['doGenerate']>>;

/** An answer Groq gave earlier, to reuse when exactly the same question comes up again. */
interface Saved {
  key: string;
  model: string;
  ms: number;
  answer: Pick<Answer, 'content' | 'finishReason' | 'usage' | 'warnings'>;
}

const TOKENS_PER_MINUTE = 8000;
const REQUESTS_PER_DAY = 100;
/** Requests per model and day that are left for people using the live site. */
const KEEP = 8;
/** What one message can need from one model, answers included. */
const TOKENS_PER_TURN = 2600;

/** Groq refuses a call, as it does without quota, or is down. */
const refusal = (statusCode: number) =>
  new APICallError({
    message: 'unavailable',
    url: 'https://api.groq.com',
    requestBodyValues: {},
    statusCode,
    responseHeaders: { 'retry-after': '600' },
  });

/**
 * The real Groq models, with a memory: a question that was answered before isn't sent again, so a
 * run can stop when the daily quota is used up and carry on the next day.
 */
export function createModels(apiKey: string, reader: string, savedIn: string) {
  const groq = createGroq({ apiKey });
  const saved = new Map<string, Saved>();
  if (existsSync(savedIn))
    for (const line of readFileSync(savedIn, 'utf8').split('\n').filter(Boolean)) {
      const one = JSON.parse(line) as Saved;
      saved.set(one.key, one);
    }
  const left = new Map<string, { requests: number; tokens: number; at: number }>();
  const sent = new Map<string, number[]>();
  const stats = { live: 0, reused: 0, reusedMs: 0 };
  let fault: Fault | null = null;

  const refilled = (id: string) => {
    const known = left.get(id);
    if (!known) return { requests: REQUESTS_PER_DAY, tokens: TOKENS_PER_MINUTE };
    const seconds = (Date.now() - known.at) / 1000;
    return {
      requests: known.requests + (seconds * REQUESTS_PER_DAY) / 86_400,
      tokens: known.tokens + (seconds * TOKENS_PER_MINUTE) / 60,
    };
  };

  const hasQuota = (id: string) => refilled(id).requests > KEEP + 1;

  const middleware = {
    specificationVersion: 'v4',
    async wrapGenerate({ doGenerate, params, model }) {
      const question = { ...params, abortSignal: undefined, headers: undefined };
      const reading = params.responseFormat?.type === 'json';
      if (fault === 'no model at all') throw refusal(503);
      if (fault === 'reader out of quota' && model.modelId === reader) throw refusal(429);
      const key = createHash('sha256')
        .update(JSON.stringify([model.modelId, question]))
        .digest('hex');
      if (fault === 'reader talks nonsense' && reading)
        return {
          content: [{ type: 'text', text: '{"intent": "ord' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: {
            inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 0, text: 0, reasoning: 0 },
          },
          warnings: [],
        };
      const known = saved.get(key);
      if (known) {
        stats.reused += 1;
        stats.reusedMs += known.ms;
        return known.answer;
      }
      if (refilled(model.modelId).requests <= KEEP) throw refusal(429);
      const started = performance.now();
      stats.live += 1;
      sent.set(model.modelId, [...(sent.get(model.modelId) ?? []), Date.now()]);
      const answer = await Promise.resolve(doGenerate()).catch((error: unknown) => {
        // The daily quota can be used up before the first answer says how much is left.
        const seconds = APICallError.isInstance(error)
          ? Number.parseFloat(error.responseHeaders?.['retry-after'] ?? '')
          : 0;
        if (seconds > 60)
          left.set(model.modelId, { requests: 0, tokens: TOKENS_PER_MINUTE, at: Date.now() });
        throw error;
      });
      const { content, finishReason, usage, warnings, response } = answer;
      const header = (name: string) =>
        Number.parseFloat(response?.headers?.[`x-ratelimit-remaining-${name}`] ?? '');
      const [requests, tokens] = [header('requests'), header('tokens')];
      if (Number.isFinite(requests) && Number.isFinite(tokens))
        left.set(model.modelId, { requests, tokens, at: Date.now() });
      const ms = Math.round(performance.now() - started);
      const one = {
        key,
        model: model.modelId,
        ms,
        answer: { content, finishReason, usage, warnings },
      };
      saved.set(key, one);
      appendFileSync(savedIn, `${JSON.stringify(one)}\n`);
      return answer;
    },
  } satisfies Middleware;

  return {
    stats,
    model: (id: string): LanguageModel => wrapLanguageModel({ model: groq(id), middleware }),
    fail(next: Fault | null) {
      fault = next;
    },
    requestsLeft: (id: string) => Math.floor(refilled(id).requests),
    hasQuota,
    /** Waits until these models have room for one more message, as a person's pace would allow. */
    async makeRoom(ids: readonly string[]): Promise<void> {
      const busy = (id: string) =>
        refilled(id).tokens < TOKENS_PER_TURN ||
        (sent.get(id) ?? []).filter((at) => at > Date.now() - 60_000).length >= 7;
      while (ids.some((id) => hasQuota(id) && busy(id)))
        await new Promise((done) => setTimeout(done, 500));
    },
  };
}
export type Models = ReturnType<typeof createModels>;
