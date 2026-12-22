import { llmQuota, users } from '@twiggy/db';
import { eq } from 'drizzle-orm';
import type { Deps } from './context';
import { TwiggyError } from './errors';
import { countRequest } from './rate-limit';

/** Groq's free-tier limits for one model (docs/AGENT_DESIGN.md §2.1). */
export interface LlmLimits {
  requestsPerMinute: number;
  requestsPerDay: number;
  tokensPerMinute: number;
  /** Requests per day that only admin, demo and eval users may use. */
  reservedRequests: number;
}

/** What Groq's response headers said. */
export interface Headroom {
  requestsLeft?: number;
  tokensLeft?: number;
  retryAfterSeconds?: number;
}

/** Enough for one call. With less than this left, Groq would refuse it. */
const TOKENS_PER_CALL = 1900;

/**
 * Tracks each model's quota in Postgres, because serverless instances don't share memory.
 * Groq refills quotas bit by bit, so what is left grows with the time since it last told us.
 */
export function llmQuotaService(deps: Deps, limits: LlmLimits) {
  const { db, now } = deps;
  return {
    /** Admin, demo and eval users may also use the reserved part of the quota. */
    async mayUseReserve(userId: string): Promise<boolean> {
      const [user] = await db
        .select({ quotaClass: users.quotaClass })
        .from(users)
        .where(eq(users.id, userId));
      return user?.quotaClass === 'reserved';
    },

    /** Counts one call to a model. False if there is no quota for it right now. */
    async take(model: string, useReserve: boolean): Promise<boolean> {
      const at = now();
      const [known] = await db.select().from(llmQuota).where(eq(llmQuota.model, model));
      if (known) {
        const seconds = (at.getTime() - known.updatedAt.getTime()) / 1000;
        const requests =
          (known.requestsLeft ?? limits.requestsPerDay) +
          (seconds * limits.requestsPerDay) / 86_400;
        const tokens =
          (known.tokensLeft ?? limits.tokensPerMinute) + (seconds * limits.tokensPerMinute) / 60;
        if (known.blockedUntil && known.blockedUntil > at) return false;
        if (requests < 1 + (useReserve ? 0 : limits.reservedRequests)) return false;
        if (tokens < TOKENS_PER_CALL) return false;
      }
      try {
        const perMinute = { limit: limits.requestsPerMinute, windowSeconds: 60 };
        await countRequest(deps, `llm:${model}`, perMinute);
        return true;
      } catch (error) {
        if (error instanceof TwiggyError && error.code === 'RATE_LIMITED') return false;
        throw error;
      }
    },

    async report(model: string, headroom: Headroom): Promise<void> {
      const at = now();
      const { requestsLeft = null, tokensLeft = null, retryAfterSeconds } = headroom;
      const blockedUntil =
        retryAfterSeconds === undefined ? null : new Date(at.getTime() + retryAfterSeconds * 1000);
      const values = { requestsLeft, tokensLeft, blockedUntil, updatedAt: at };
      await db
        .insert(llmQuota)
        .values({ model, ...values })
        .onConflictDoUpdate({ target: llmQuota.model, set: values });
    },
  };
}
