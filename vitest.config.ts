import { defineConfig } from 'vitest/config';

const tests = '{src,test}/**/*';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts', `{apps,packages}/*/${tests}.test.ts`],
          exclude: ['**/node_modules/**', '**/*.int.test.ts'],
        },
      },
      {
        // Needs Postgres: `docker compose up -d`.
        test: {
          name: 'integration',
          include: ['tests/**/*.int.test.ts', `{apps,packages}/*/${tests}.int.test.ts`],
          testTimeout: 30_000, // only to catch hangs: a laptop on battery is slow
          hookTimeout: 30_000,
          expect: { poll: { timeout: 10_000 } },
        },
      },
    ],
    coverage: {
      // The business rules decide what is safe to order, so every line and branch must be tested.
      include: ['packages/domain/src/**'],
      thresholds: { 100: true },
      reporter: ['text'],
    },
  },
});
