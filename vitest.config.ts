import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', '{apps,packages}/*/{src,test}/**/*.test.ts'],
    coverage: {
      // The business rules decide what is safe to order, so every line and branch must be tested.
      include: ['packages/domain/src/**'],
      thresholds: { 100: true },
      reporter: ['text'],
    },
  },
});
