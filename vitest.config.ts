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
          testTimeout: 15_000,
          hookTimeout: 30_000,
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
