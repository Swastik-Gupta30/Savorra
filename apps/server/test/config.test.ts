import { describe, expect, it } from 'vitest';
import { readConfig } from '../src/config';

describe('readConfig', () => {
  it('has working defaults for local development', () => {
    const { genie, ...rest } = readConfig({ PUBLIC_BASE_URL: '' });
    expect(genie).toMatchObject({ mcpUrl: 'http://localhost:3000/mcp', groqApiKey: null });
    expect(rest).toEqual({
      port: 3000,
      publicUrl: 'http://localhost:3000',
      secureCookies: false,
      trustForwardedFor: false,
      core: {
        timeScale: 20,
        enforceSchedule: false,
        confirmationTtlSeconds: 300,
        evalTokenTtlDays: 7,
      },
      live: { pollMs: 2_000, maxMs: 240_000 },
    });
  });

  it('uses the production address on Vercel', () => {
    const env = { VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'savorra.example' };
    expect(readConfig(env)).toMatchObject({
      publicUrl: 'https://savorra.example',
      genie: { mcpUrl: 'https://savorra.example/mcp' },
      secureCookies: true,
      trustForwardedFor: true,
    });
    expect(readConfig({ ...env, PUBLIC_BASE_URL: 'https://a.example/' }).publicUrl).toBe(
      'https://a.example',
    );
  });

  it('refuses settings it cannot read', () => {
    expect(() => readConfig({ ENFORCE_SCHEDULE: 'maybe' })).toThrow();
    expect(() => readConfig({ SIM_TIME_SCALE: '0' })).toThrow();
  });
});
