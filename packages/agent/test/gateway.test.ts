import { APICallError, generateText, type LanguageModelUsage } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { createGateway, type QuotaStore } from '../src/gateway';

const usage = {
  inputTokens: { total: 900, noCache: 388, cacheRead: 512, cacheWrite: 0 },
  outputTokens: { total: 40, text: 30, reasoning: 10 },
};
const says = (text: string, headers: Record<string, string> = {}) =>
  new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage,
      warnings: [],
      response: { headers },
    }),
  });
const fails = (statusCode: number, headers: Record<string, string> = {}) =>
  new MockLanguageModelV4({
    doGenerate: async () => {
      throw new APICallError({
        message: 'refused',
        url: 'https://api.groq.com',
        requestBodyValues: {},
        statusCode,
        responseHeaders: headers,
      });
    },
  });

interface Answer {
  text: string;
  usage: LanguageModelUsage;
  response: { headers?: Record<string, string> };
}

function setup(models: Record<string, MockLanguageModelV4>, noQuota: string[] = []) {
  const report = vi.fn<QuotaStore['report']>(async () => {});
  const quota = { take: async (model: string) => !noQuota.includes(model), report };
  const chain = Object.keys(models);
  const gateway = createGateway({
    model: (id) => models[id] as MockLanguageModelV4,
    chains: { understand: chain, narrate: chain, delegate: chain },
    quota,
  });
  const ask = (problemWith?: (answer: Answer) => string | null) =>
    gateway.run<Answer>(
      'narrate',
      async (model, abortSignal) => {
        const r = await generateText({ model, abortSignal, prompt: 'Hi', maxRetries: 0 });
        return { text: r.text, usage: r.usage, response: r.finalStep.response };
      },
      problemWith,
    );
  return { gateway, report, ask };
}

describe('the model gateway', () => {
  it('records what a call used and what quota is left', async () => {
    const headers = {
      'x-ratelimit-remaining-requests': '87',
      'x-ratelimit-remaining-tokens': '6200',
    };
    const { gateway, report, ask } = setup({ main: says('Hello', headers) });
    expect((await ask())?.text).toBe('Hello');
    expect(gateway.calls).toMatchObject([
      { role: 'narrate', model: 'main', input_tokens: 900, cached_tokens: 512, output_tokens: 40 },
    ]);
    expect(report).toHaveBeenCalledWith('main', { requestsLeft: 87, tokensLeft: 6200 });
  });

  it('moves on when a model is out of quota, without calling it', async () => {
    const main = says('main');
    const { gateway, ask } = setup({ main, spare: says('spare') }, ['main']);
    expect((await ask())?.text).toBe('spare');
    expect(main.doGenerateCalls).toHaveLength(0);
    expect(gateway.calls).toMatchObject([{ model: 'spare', fallback: true }]);
  });

  it('moves on after a long 429, and remembers how long the model is blocked', async () => {
    const { gateway, report, ask } = setup({
      main: fails(429, { 'retry-after': '42' }),
      spare: says('spare'),
    });
    expect((await ask())?.text).toBe('spare');
    expect(gateway.calls.map((c) => c.error)).toEqual(['HTTP 429', null]);
    expect(report).toHaveBeenCalledWith('main', expect.objectContaining({ retryAfterSeconds: 42 }));
  });

  it('waits out a short 429 and tries the same model once more', async () => {
    const main = fails(429, { 'retry-after': '0.01' });
    const { ask } = setup({ main, spare: says('spare') });
    expect((await ask())?.text).toBe('spare');
    expect(main.doGenerateCalls).toHaveLength(2);
  });

  it('answers null when every model fails, and never throws', async () => {
    const { gateway, ask } = setup({ main: fails(500), spare: fails(503) });
    expect(await ask()).toBeNull();
    expect(gateway.reached('narrate')).toBe(false);
  });

  it('drops a bad answer without asking another model', async () => {
    const spare = says('spare');
    const { gateway, ask } = setup({ main: says('Order placed!'), spare });
    expect(await ask(() => 'it sounds like an order was placed')).toBeNull();
    expect(gateway.calls[0]?.error).toBe('rejected: it sounds like an order was placed');
    expect(gateway.reached('narrate')).toBe(true);
    expect(spare.doGenerateCalls).toHaveLength(0);
  });

  it('makes no calls without an API key', async () => {
    const chains = { understand: ['main'], narrate: ['main'], delegate: ['main'] };
    const quota = { take: async () => true, report: async () => {} };
    const gateway = createGateway({ model: null, chains, quota });
    expect(await gateway.run('narrate', () => Promise.reject(new Error('called')))).toBeNull();
    expect(gateway.calls).toEqual([]);
  });
});
