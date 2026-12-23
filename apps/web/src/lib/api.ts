import type { ErrorCode } from '@twiggy/schemas';
import { toYou } from './format';

/** An answer the server gave us in its own words. They are written for people, so show them. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'OFFLINE';
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: ErrorCode | 'OFFLINE',
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Countdowns compare server times, and this device's clock may be wrong. */
let clockSkew = 0;
export const serverNow = (): number => Date.now() + clockSkew;

let onSignedOut = () => {};
export const whenSignedOut = (handler: () => void): void => {
  onSignedOut = handler;
};

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** Sends a request and turns every kind of failure into an ApiError. */
export async function request(
  method: Method,
  path: string,
  body?: object | Blob,
  signal?: AbortSignal,
): Promise<Response> {
  const recording = body instanceof Blob;
  const res = await fetch(`/api${path}`, {
    method,
    ...(body && {
      body: recording ? body : JSON.stringify(body),
      headers: { 'Content-Type': recording ? body.type : 'application/json' },
    }),
    ...(signal && { signal }),
  }).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    throw new ApiError(0, 'OFFLINE', "Twiggy can't be reached. Check your connection.");
  });
  const date = Date.parse(res.headers.get('date') ?? '');
  if (!Number.isNaN(date) && Math.abs(date - Date.now()) > 2_000) clockSkew = date - Date.now();
  if (res.ok) return res;

  const answer = (await res.json().catch(() => null)) as {
    error?: { code: ErrorCode; message: string; details?: Record<string, unknown> };
  } | null;
  // A wrong password is also a 401, but nobody was signed out by it.
  const loggingIn = path === '/auth/login';
  if (res.status === 401 && !loggingIn) onSignedOut();
  const { code = 'INTERNAL', message, details } = answer?.error ?? {};
  throw new ApiError(res.status, code, (loggingIn && message) || friendly(code, message), details);
}

/** The few codes whose message is meant for developers. */
function friendly(code: ErrorCode, message: string | undefined): string {
  if (code === 'INTERNAL') return 'Something went wrong on our side. Please try again.';
  if (code === 'UNAUTHENTICATED') return 'You have been signed out. Please log in again.';
  if (code === 'RATE_LIMITED') return 'That was a lot at once. Wait a few seconds and try again.';
  return message ? toYou(message) : 'Something went wrong. Please try again.';
}

async function json<T>(method: Method, path: string, body?: object): Promise<T> {
  const res = await request(method, path, body);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => json<T>('GET', path),
  post: <T>(path: string, body: object = {}) => json<T>('POST', path, body),
  patch: <T>(path: string, body: object) => json<T>('PATCH', path, body),
  delete: <T>(path: string) => json<T>('DELETE', path),
};

export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
