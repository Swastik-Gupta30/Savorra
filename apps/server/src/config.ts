import type { CoreConfig } from '@twiggy/core';
import { CONFIRMATION_TTL_SECONDS } from '@twiggy/domain';
import { z } from 'zod';

const flag = z.stringbool().default(false);

const environment = z.object({
  PORT: z.coerce.number().int().default(3000),
  NODE_ENV: z.string().optional(),
  VERCEL: z.string().optional(),
  VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
  PUBLIC_BASE_URL: z.url().optional(),
  SIM_TIME_SCALE: z.coerce.number().positive().default(20),
  ENFORCE_SCHEDULE: flag,
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(CONFIRMATION_TTL_SECONDS),
  EVAL_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
});

export interface ServerConfig {
  port: number;
  /** Where clients reach us. Always from settings, never from a request's Host header. */
  publicUrl: string;
  /** Send cookies over HTTPS only. */
  secureCookies: boolean;
  /** Vercel sets x-forwarded-for itself. Anywhere else, a client could forge it. */
  trustForwardedFor: boolean;
  core: CoreConfig;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  // An empty value in .env means "not set".
  const e = environment.parse(
    Object.fromEntries(Object.entries(env).filter(([, value]) => value !== '')),
  );
  const onVercel = e.VERCEL !== undefined;
  const vercelUrl = e.VERCEL_PROJECT_PRODUCTION_URL && `https://${e.VERCEL_PROJECT_PRODUCTION_URL}`;
  return {
    port: e.PORT,
    publicUrl: (e.PUBLIC_BASE_URL ?? vercelUrl ?? `http://localhost:${e.PORT}`).replace(/\/$/, ''),
    secureCookies: onVercel || e.NODE_ENV === 'production',
    trustForwardedFor: onVercel,
    core: {
      timeScale: e.SIM_TIME_SCALE,
      enforceSchedule: e.ENFORCE_SCHEDULE,
      confirmationTtlSeconds: e.CONFIRMATION_TTL_SECONDS,
      evalTokenTtlDays: e.EVAL_TOKEN_TTL_DAYS,
    },
  };
}
