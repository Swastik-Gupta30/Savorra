import type { Database } from '@twiggy/db';
import { TwiggyError } from './errors';

export interface CoreConfig {
  /** How many times faster than real life orders move. */
  timeScale: number;
  /** Also refuse orders outside opening hours. Off: only `is_open` counts. */
  enforceSchedule: boolean;
  confirmationTtlSeconds: number;
  evalTokenTtlDays: number;
}

export interface Deps {
  db: Database;
  now: () => Date;
  config: CoreConfig;
}

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
/** The pool or an open transaction. */
export type Queryable = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

export type TokenKind = 'session' | 'pat' | 'eval' | 'agent';
export const SCOPES = ['catalog:read', 'cart:write', 'orders:write'] as const;
export type Scope = (typeof SCOPES)[number];

/** Who is calling. Every query for user data filters on `userId`; there is no "act as". */
export interface AuthContext {
  userId: string;
  tokenId: string;
  kind: TokenKind;
  scopes: readonly string[];
}

/** Enough to find a user's own rows. */
export type Owner = Pick<AuthContext, 'userId'>;

export function requireScope(ctx: AuthContext, scope: Scope): void {
  if (!ctx.scopes.includes(scope))
    throw new TwiggyError('FORBIDDEN', `This token does not have the ${scope} scope.`);
}

/**
 * Diet, allergens, addresses and tokens change only in the web app. An AI client holding a bearer
 * token can never loosen a user's safety settings or redirect their food.
 */
export function requireSession(ctx: AuthContext): void {
  if (ctx.kind !== 'session')
    throw new TwiggyError('FORBIDDEN', 'This can only be changed in the Twiggy web app.');
}
