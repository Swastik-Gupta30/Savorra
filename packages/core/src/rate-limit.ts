import { rateLimits } from '@twiggy/db';
import { sql } from 'drizzle-orm';
import type { Deps } from './context';
import { TwiggyError } from './errors';

export interface RateLimit {
  limit: number;
  windowSeconds: number;
}

export interface RateLimitState {
  limit: number;
  remaining: number;
  resetSeconds: number;
  /** True for the first request in this window. */
  first: boolean;
}

/** Counts one request in a fixed window, and refuses it once the limit is passed. */
export async function countRequest(
  { db, now }: Deps,
  key: string,
  { limit, windowSeconds }: RateLimit,
): Promise<RateLimitState> {
  const seconds = Math.floor(now().getTime() / 1000);
  const start = seconds - (seconds % windowSeconds);
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart: new Date(start * 1000), count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  const count = row?.count ?? 1;
  const resetSeconds = start + windowSeconds - seconds;
  if (count > limit)
    throw new TwiggyError('RATE_LIMITED', 'Too many requests.', {
      limit,
      retry_after_seconds: resetSeconds,
    });
  return { limit, remaining: limit - count, resetSeconds, first: count === 1 };
}
