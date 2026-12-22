import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (file: string): Record<string, string> =>
  JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));

it('Vercel installs and builds with the pnpm version this repository pins', () => {
  const { packageManager } = read('package.json');
  const { installCommand, buildCommand } = read('vercel.json');
  expect(installCommand).toContain(`npx --yes ${packageManager} install`);
  expect(buildCommand).toContain(`npx --yes ${packageManager} build:vercel`);
});
