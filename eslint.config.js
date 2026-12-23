import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Which @twiggy/* imports each package may use (docs/ARCHITECTURE.md §3.2).
 * The important one: `agent` must reach the commerce core through MCP only.
 */
const allowedImports = {
  'packages/domain': [],
  'packages/schemas': ['domain'],
  'packages/db': ['domain'],
  'packages/core': ['domain', 'domain/lexicon', 'db', 'schemas'],
  'packages/agent': ['schemas', 'domain/lexicon'],
  'packages/evals': ['agent', 'schemas', 'domain'],
  'apps/server': ['domain', 'db', 'schemas', 'core', 'agent'],
  'apps/web': ['schemas'],
};

const siblingPath = '\\.\\./(domain|schemas|db|core|agent|evals|server|web)(/|$)';

function importRules(name, allowed, extraPatterns = []) {
  const except = allowed.length ? `(?!(${allowed.join('|')})$)` : '';
  return {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            regex: `^@twiggy/${except}`,
            message: `${name} may only import: ${allowed.join(', ') || 'no workspace packages'}.`,
          },
          { regex: siblingPath, message: 'Import other packages by name, not by path.' },
          ...extraPatterns,
        ],
      },
    ],
  };
}

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/coverage/**', '.vercel/**', '.claude/**', 'reports/**', 'data/**'],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    languageOptions: { globals: globals.node },
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/^@twiggy|^\\.\\.\\u002F\\.\\.\\u002F/]',
          message: 'Use a static import so package boundaries can be checked.',
        },
      ],
    },
  },
  { files: ['apps/web/**'], languageOptions: { globals: globals.browser } },
  ...Object.entries(allowedImports).map(([dir, allowed]) => ({
    files: [`${dir}/**/*.{ts,tsx}`],
    rules: importRules(dir, allowed),
  })),
  // Tests may also create databases of their own.
  ...['packages/core', 'apps/server'].map((dir) => ({
    files: [`${dir}/test/**/*.ts`],
    rules: importRules(dir, [...allowedImports[dir], 'db/testing']),
  })),
  {
    files: ['packages/domain/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: importRules(
      'packages/domain',
      [],
      [{ regex: '^node:', message: 'packages/domain is pure: no I/O or Node APIs.' }],
    ),
  },
  {
    // The oracle re-implements the rules independently so a pricing bug can't grade itself.
    files: ['packages/evals/src/oracle/**/*.ts'],
    rules: importRules('the eval oracle', []),
  },
);
