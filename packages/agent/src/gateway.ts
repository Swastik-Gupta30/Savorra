import { APICallError, type LanguageModel, type LanguageModelUsage } from 'ai';

/** Each job starts on a different model, because Groq counts quota per model. */
export type Role = 'understand' | 'narrate' | 'delegate';

/** Where quota is counted. Postgres in the app, because serverless instances share no memory. */
export interface QuotaStore {
  /** Counts one call. False if the model has no quota left right now. */
  take(model: string): Promise<boolean>;
  report(
    model: string,
    headroom: { requestsLeft?: number; tokensLeft?: number; retryAfterSeconds?: number },
  ): Promise<void>;
}

/** What one call used. Saved with the message, so evals can add it up. */
export interface LlmCall {
  role: Role;
  model: string;
  input_tokens: number;
  cached_tokens: number;
  output_tokens: number;
  latency_ms: number;
  /** True if an earlier model in the chain could not answer. */
  fallback: boolean;
  error: string | null;
}

export interface GatewayOptions {
  /** Creates a model by id. Null without an API key: Genie then works from templates. */
  model: ((id: string) => LanguageModel) | null;
  /** Tried in order for each job. */
  chains: Record<Role, readonly string[]>;
  quota: QuotaStore;
}

/** The parts of an AI SDK result the gateway reads. */
interface Result {
  usage: LanguageModelUsage;
  response: { headers?: Record<string, string> };
}

const REJECTED = 'rejected';
const LONGEST_WAIT_SECONDS = 3;
const TIMEOUT_MS: Record<Role, number> = { understand: 8_000, narrate: 8_000, delegate: 15_000 };

const wait = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));
export const numberIn = (headers: Record<string, string> | undefined, name: string) => {
  const value = Number.parseFloat(headers?.[name] ?? '');
  return Number.isFinite(value) ? value : undefined;
};

/**
 * Calls Groq within its free tier: counts each call, reads the quota headers, and moves to the next
 * model when one is out of quota or fails. It never throws: null means "carry on without a model".
 */
export function createGateway({ model, chains, quota }: GatewayOptions) {
  const calls: LlmCall[] = [];

  const report = (id: string, headers: Record<string, string> | undefined, blocked?: number) =>
    quota.report(id, {
      requestsLeft: numberIn(headers, 'x-ratelimit-remaining-requests'),
      tokensLeft: numberIn(headers, 'x-ratelimit-remaining-tokens'),
      retryAfterSeconds: blocked,
    });

  async function attempt<R extends Result>(
    role: Role,
    id: string,
    fallback: boolean,
    use: (model: LanguageModel, signal: AbortSignal) => Promise<R>,
  ): Promise<{ result: R } | { retryAfter: number | null }> {
    if (!model || !(await quota.take(id))) return { retryAfter: null };
    const started = performance.now();
    const call: LlmCall = {
      role,
      model: id,
      input_tokens: 0,
      cached_tokens: 0,
      output_tokens: 0,
      latency_ms: 0,
      fallback,
      error: null,
    };
    calls.push(call);
    try {
      const result = await use(model(id), AbortSignal.timeout(TIMEOUT_MS[role]));
      call.input_tokens = result.usage.inputTokens ?? 0;
      call.cached_tokens = result.usage.inputTokenDetails.cacheReadTokens ?? 0;
      call.output_tokens = result.usage.outputTokens ?? 0;
      await report(id, result.response.headers);
      return { result };
    } catch (error) {
      const api = APICallError.isInstance(error) ? error : null;
      const { code = '' } = (api?.data as { error?: { code?: string } } | undefined)?.error ?? {};
      call.error = api?.statusCode
        ? `HTTP ${api.statusCode} ${code}`.trim()
        : (error as Error).name;
      if (api?.statusCode !== 429) return { retryAfter: null };
      const seconds = numberIn(api.responseHeaders, 'retry-after') ?? 60;
      if (seconds > LONGEST_WAIT_SECONDS) await report(id, api.responseHeaders, seconds);
      return { retryAfter: seconds };
    } finally {
      call.latency_ms = Math.round(performance.now() - started);
    }
  }

  return {
    /** Every call made this turn, failed ones included. */
    calls: calls as readonly LlmCall[],
    /** Did any model answer, whether or not the answer was any good? */
    reached: (role: Role): boolean =>
      calls.some((c) => c.role === role && (c.error === null || c.error.startsWith(REJECTED))),
    async run<R extends Result>(
      role: Role,
      use: (model: LanguageModel, signal: AbortSignal) => Promise<R>,
      /** Says what is wrong with an answer. A bad one is dropped, and no other model is asked. */
      problemWith: (result: R) => string | null = () => null,
    ): Promise<R | null> {
      for (const [i, id] of [...new Set(chains[role])].entries()) {
        let outcome = await attempt(role, id, i > 0, use);
        if ('retryAfter' in outcome && outcome.retryAfter !== null) {
          if (outcome.retryAfter > LONGEST_WAIT_SECONDS) continue;
          await wait(outcome.retryAfter);
          outcome = await attempt(role, id, i > 0, use);
        }
        if (!('result' in outcome)) continue;
        const problem = problemWith(outcome.result);
        const call = calls.at(-1);
        if (problem && call) call.error = `${REJECTED}: ${problem}`;
        return problem ? null : outcome.result;
      }
      return null;
    },
  };
}
export type Gateway = ReturnType<typeof createGateway>;
