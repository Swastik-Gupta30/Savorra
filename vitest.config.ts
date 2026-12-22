import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', '{apps,packages}/*/{src,test}/**/*.test.ts'],
  },
});
