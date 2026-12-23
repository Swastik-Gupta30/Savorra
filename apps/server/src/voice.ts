import { canHear, type Heard, type Voice } from '@twiggy/agent';
import { TwiggyError, type AuthContext, type Services } from '@twiggy/core';
import type { VoiceOut } from '@twiggy/schemas';
import { Router, raw, type RequestHandler } from 'express';
import type { ServerConfig } from './config';
import { LIMITS, createAuth, withinDailyLimit } from './http';

const EXPLAIN = {
  silence: "I didn't hear any words. Try again, a little closer to the microphone.",
  unclear: "I couldn't make that out. Please say it again, or type it.",
  unavailable: "Voice isn't available right now. Type your message, or try again in a minute.",
  daily: "You have used up today's voice messages. Typing always works.",
} as const;

/**
 * Speech to text for the web app (docs/API_SPECIFICATION.md §4.7). It only writes down what was
 * said: nothing is sent to Genie until the user sends it.
 */
export function createVoiceApi(services: Services, config: ServerConfig, voice: Voice): Router {
  const api = Router();
  const { signedIn, limit } = createAuth(services, config);
  const { limits, recordingsPerDay } = config.genie;
  const quota = services.llmQuota(limits);

  async function hear(ctx: AuthContext, data: Buffer, type: string): Promise<VoiceOut> {
    if (!(await withinDailyLimit(services, `voice-day:${ctx.userId}`, recordingsPerDay)))
      return { text: '', note: EXPLAIN.daily };
    const useReserve = await quota.mayUseReserve(ctx.userId);
    const heard: Heard = await voice.hear(
      { data: new Uint8Array(data), type },
      { take: (model) => quota.take(model, useReserve), report: quota.report },
    );
    return 'text' in heard
      ? { text: heard.text, note: null }
      : { text: '', note: EXPLAIN[heard.problem] };
  }

  /** Before a byte of the recording is read. */
  const mayRecord: RequestHandler = async (_req, res, next) => {
    const ctx = res.locals.ctx as AuthContext;
    if (ctx.kind !== 'session')
      throw new TwiggyError('FORBIDDEN', 'Voice is only available in the Twiggy web app.');
    await limit(res, `voice:${ctx.userId}`, LIMITS.voice);
    next();
  };
  const body = raw({ type: 'audio/*', limit: '1mb' });
  const transcribe: RequestHandler = async (req, res) => {
    const type = req.get('content-type') ?? '';
    if (!Buffer.isBuffer(req.body) || req.body.length === 0 || !canHear(type))
      throw new TwiggyError('VALIDATION_ERROR', 'Send a recording, such as audio/webm.', {
        issues: [],
      });
    res.json(await hear(res.locals.ctx as AuthContext, req.body, type));
  };
  api.post('/transcribe', ...signedIn, mayRecord, body, transcribe);
  return api;
}
