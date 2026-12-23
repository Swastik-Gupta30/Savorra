import {
  SESSION_DAYS,
  TwiggyError,
  type AuthContext,
  type RateLimit,
  type Services,
} from '@twiggy/core';
import { createHash, randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { ZodError, z } from 'zod';
import type { ServerConfig } from './config';

const COOKIE = 'twg_session';

/** Rate limits, counted in Postgres (docs/API_SPECIFICATION.md §6). */
export const LIMITS = {
  user: { limit: 300, windowSeconds: 60 },
  mcp: { limit: 120, windowSeconds: 60 },
  /** Template replies cost nothing, so this only stops floods. Groq's quota has its own limits. */
  chat: { limit: 20, windowSeconds: 60 },
  voice: { limit: 6, windowSeconds: 60 },
  login: { limit: 10, windowSeconds: 60 },
  evalTokenPerIp: { limit: 60, windowSeconds: 60 },
  evalTokenPerDay: { limit: 2000, windowSeconds: 24 * 60 * 60 },
} satisfies Record<string, RateLimit>;

const DAY = 24 * 60 * 60;

/** Counts one more use today. False once the limit is reached, for features that can do without. */
export async function withinDailyLimit(
  services: Services,
  key: string,
  limit: number,
): Promise<boolean> {
  try {
    await services.countRequest(key, { limit, windowSeconds: DAY });
    return true;
  } catch (error) {
    if (error instanceof TwiggyError && error.code === 'RATE_LIMITED') return false;
    throw error;
  }
}

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.locals.requestId = randomUUID();
  res.set({
    'X-Request-Id': res.locals.requestId,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
  });
  next();
};

/** Validates input against the shared contract. Failures become VALIDATION_ERROR. */
export const parse = <T extends z.ZodType>(schema: T, value: unknown): z.output<T> =>
  schema.parse(value ?? {});

/** Another user's id, a made-up one and a malformed one all get the same answer. */
export function uuidParam(req: Request, what: string): string {
  const { success, data } = z.uuid().safeParse(req.params.id);
  if (!success) throw new TwiggyError('NOT_FOUND', `You have no such ${what}.`);
  return data;
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);
  const known = explain(error, res);
  setErrorHeaders(known, res);
  res.status(known.status).json({ error: errorBody(known), request_id: res.locals.requestId });
};

export const errorBody = ({ code, message, hint, details }: TwiggyError) => ({
  code,
  message,
  hint: hint ?? null,
  details,
});

export function setErrorHeaders(error: TwiggyError, res: Response): void {
  const retryAfter = error.details.retry_after_seconds;
  if (typeof retryAfter === 'number') res.set('Retry-After', String(retryAfter));
  if (error.code === 'UNAUTHENTICATED') res.set('WWW-Authenticate', 'Bearer realm="twiggy"');
}

/** Turns anything that was thrown into an error the client may see, and logs our own bugs. */
export function explain(error: unknown, res: Response): TwiggyError {
  const known = toTwiggyError(error);
  if (known.code === 'INTERNAL') {
    // A failed query's own message lists its parameters, which can be personal. Its cause doesn't.
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    console.error(`[${res.locals.requestId}]`, cause);
  }
  return known;
}

function toTwiggyError(error: unknown): TwiggyError {
  if (error instanceof TwiggyError) return error;
  if (error instanceof ZodError) {
    const issues = error.issues.map(({ path, message }) => ({ path: path.join('.'), message }));
    const [first] = issues;
    const where = first?.path ? `${first.path}: ` : '';
    return new TwiggyError('VALIDATION_ERROR', `${where}${first?.message}`, { issues });
  }
  // Express and its JSON parser mark bad requests with a 4xx status.
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500)
    return new TwiggyError(
      'VALIDATION_ERROR',
      status === 413 ? 'The request is too large.' : 'The request is not valid JSON.',
      { issues: [] },
    );
  return new TwiggyError('INTERNAL', 'Something went wrong on our side.');
}

export function createAuth(services: Services, config: ServerConfig) {
  const cookieOptions = {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax',
    path: '/',
  } as const;

  async function limit(res: Response, key: string, rule: RateLimit) {
    const state = await services.countRequest(key, rule);
    res.set({
      'RateLimit-Limit': String(state.limit),
      'RateLimit-Remaining': String(state.remaining),
      'RateLimit-Reset': String(state.resetSeconds),
    });
    return state;
  }

  /** The caller's address, hashed: we need to count it, not to know it. */
  function clientKey(req: Request): string {
    const forwarded = config.trustForwardedFor ? req.get('x-forwarded-for')?.split(',')[0] : null;
    const ip = forwarded?.trim() || req.socket.remoteAddress || 'unknown';
    return createHash('sha256').update(ip).digest('base64url').slice(0, 22);
  }

  /** A session belongs in the browser's cookie, and every other token in the header. */
  async function contextOf(token: string | undefined, isSession: boolean): Promise<AuthContext> {
    const ctx = token ? await services.accounts.authenticate(token) : null;
    if (!ctx || (ctx.kind === 'session') !== isSession)
      throw new TwiggyError('UNAUTHENTICATED', 'A valid token or session is required.');
    return ctx;
  }
  const fromHeader = (req: Request) =>
    contextOf(/^Bearer +(\S+)$/i.exec(req.get('authorization') ?? '')?.[1], false);

  const authenticate: RequestHandler = async (req, res, next) => {
    const useCookie = req.get('authorization') === undefined;
    const ctx = await (useCookie ? contextOf(readCookie(req), true) : fromHeader(req));
    if (useCookie) assertSameOrigin(req);
    await limit(res, `user:${ctx.userId}`, LIMITS.user);
    res.locals.ctx = ctx;
    next();
  };

  return {
    limit,
    clientKey,
    /** For AI clients: cookies are never looked at. */
    fromHeader,
    /** For handlers that write their own response. The caller is in `res.locals.ctx`. */
    signedIn: [authenticate],
    /** Wraps a handler that needs a signed-in user. What it returns is sent as JSON. */
    user: (
      handler: (ctx: AuthContext, req: Request, res: Response) => Promise<unknown>,
    ): RequestHandler[] => [
      authenticate,
      async (req, res) => {
        const body = await handler(res.locals.ctx as AuthContext, req, res);
        if (body === undefined) res.status(204).end();
        else res.json(body);
      },
    ],
    setSession: (res: Response, token: string) =>
      res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 24 * 3600 * 1000 }),
    clearSession: (res: Response) => res.clearCookie(COOKIE, cookieOptions),
  };
}

export const readCookie = (req: Request): string | undefined =>
  /(?:^|;\s*)twg_session=([^;]+)/.exec(req.get('cookie') ?? '')?.[1];

/** Stops other websites from acting with the user's cookie (CSRF). */
export function assertSameOrigin(req: Request): void {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origin = req.get('origin');
  const host = origin && URL.canParse(origin) ? new URL(origin).host : null;
  if (host === null || host !== req.get('host'))
    throw new TwiggyError('FORBIDDEN', 'This request must come from the Twiggy web app.');
  // Forms on other websites can't send either of these types.
  if (Number(req.get('content-length') ?? 0) > 0 && !req.is(['application/json', 'audio/*']))
    throw new TwiggyError('VALIDATION_ERROR', 'Send JSON.', { issues: [] });
}
