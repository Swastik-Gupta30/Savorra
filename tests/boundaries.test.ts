import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// Proves the package boundaries in eslint.config.js really fail lint.
const eslint = new ESLint();
const BOUNDARY_RULES = ['no-restricted-imports', 'no-restricted-syntax'];

async function isBlocked(filePath: string, code: string): Promise<boolean> {
  const [result] = await eslint.lintText(code, { filePath });
  if (!result || result.fatalErrorCount > 0) throw new Error(`could not lint ${filePath}`);
  return result.messages.some((m) => m.ruleId !== null && BOUNDARY_RULES.includes(m.ruleId));
}

const agent = 'packages/agent/src/x.ts';
const oracle = 'packages/evals/src/oracle/x.ts';

describe('package boundaries', () => {
  // Loading the TypeScript rules is slow while the database tests start up next to it.
  beforeAll(() => eslint.calculateConfigForFile(agent), 30_000);

  it.each([
    [agent, `import { x } from '@twiggy/db'; x();`],
    [agent, `import type { X } from '@twiggy/core'; export type Y = X;`],
    [agent, `import { x } from '@twiggy/domain'; x();`],
    [agent, `import { x } from '../../core/src/index'; x();`],
    [agent, `await import('@twiggy/core');`],
    [agent, `await import('../../core/src/index');`],
    [oracle, `import { x } from '@twiggy/domain'; x();`],
    ['packages/domain/src/x.ts', `import { readFileSync } from 'node:fs'; readFileSync('x');`],
    ['packages/core/src/x.ts', `import { x } from '@twiggy/agent'; x();`],
  ])('%s blocks: %s', async (file, code) => {
    expect(await isBlocked(file, code)).toBe(true);
  });

  it.each([
    [agent, `import { x } from '@twiggy/schemas'; x();`],
    [agent, `import { x } from '@twiggy/domain/lexicon'; x();`],
    ['packages/core/src/x.ts', `import { x } from '@twiggy/db'; x();`],
  ])('%s allows: %s', async (file, code) => {
    expect(await isBlocked(file, code)).toBe(false);
  });
});
