import type { GenieConfig } from '@twiggy/agent';
import type { CoreConfig, LlmLimits } from '@twiggy/core';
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
  GROQ_API_KEY: z.string().optional(),
  GENIE_MODEL: z.string().default('openai/gpt-oss-120b'),
  GENIE_UNDERSTAND_MODEL: z.string().default('openai/gpt-oss-20b'),
  GENIE_FALLBACK_MODELS: z.string().default('qwen/qwen3.8-27b'),
  VOICE_MODEL: z.string().default('whisper-large-v3'),
  VOICE_DAILY_CAP: z.coerce.number().int().positive().default(20),
  GENIE_NARRATION: z.enum(['llm', 'template']).default('llm'),
  GENIE_DAILY_TURN_CAP: z.coerce.number().int().positive().default(60),
  LLM_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(9),
  LLM_RESERVE_REQUESTS: z.coerce.number().int().min(0).default(20),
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
  /** How often the live stream looks for changes, and how long one stream lasts. */
  live: { pollMs: number; maxMs: number };
  genie: GenieConfig & {
    /** Messages a day in which one user may use the language model. After that: templates. */
    modelTurnsPerDay: number;
    voiceModel: string;
    /** Recordings a day per user. Groq allows 100 a day for everybody together. */
    recordingsPerDay: number;
    limits: LlmLimits;
  };
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  // An empty value in .env means "not set".
  const e = environment.parse(
    Object.fromEntries(Object.entries(env).filter(([, value]) => value !== '')),
  );
  const onVercel = e.VERCEL !== undefined;
  const vercelUrl = e.VERCEL_PROJECT_PRODUCTION_URL && `https://${e.VERCEL_PROJECT_PRODUCTION_URL}`;
  const publicUrl = (e.PUBLIC_BASE_URL ?? vercelUrl ?? `http://localhost:${e.PORT}`).replace(
    /\/$/,
    '',
  );
  return {
    port: e.PORT,
    publicUrl,
    secureCookies: onVercel || e.NODE_ENV === 'production',
    trustForwardedFor: onVercel,
    core: {
      timeScale: e.SIM_TIME_SCALE,
      enforceSchedule: e.ENFORCE_SCHEDULE,
      confirmationTtlSeconds: e.CONFIRMATION_TTL_SECONDS,
      evalTokenTtlDays: e.EVAL_TOKEN_TTL_DAYS,
    },
    live: { pollMs: 2_000, maxMs: 4 * 60_000 },
    genie: {
      mcpUrl: `${publicUrl}/mcp`,
      groqApiKey: e.GROQ_API_KEY ?? null,
      models: {
        main: e.GENIE_MODEL,
        understand: e.GENIE_UNDERSTAND_MODEL,
        fallbacks: e.GENIE_FALLBACK_MODELS.split(',').map((id) => id.trim()),
      },
      narration: e.GENIE_NARRATION,
      modelTurnsPerDay: e.GENIE_DAILY_TURN_CAP,
      voiceModel: e.VOICE_MODEL,
      recordingsPerDay: e.VOICE_DAILY_CAP,
      limits: {
        requestsPerMinute: e.LLM_REQUESTS_PER_MINUTE,
        requestsPerDay: 100,
        tokensPerMinute: 8000,
        reservedRequests: e.LLM_RESERVE_REQUESTS,
      },
    },
  };
}
