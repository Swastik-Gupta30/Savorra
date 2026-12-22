import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../../../data/twiggy_genie_v1/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, dir));
const rows = (file: string) => JSON.parse(read(file).toString('utf8')) as { id: unknown }[];

describe('vendored dataset', () => {
  const manifest = read('SHA256SUMS')
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => line.split(/\s+/) as [hash: string, file: string]);

  it('lists every dataset file', () => {
    expect(manifest.map(([, file]) => file).sort()).toEqual([
      'README.md',
      'dishes.csv',
      'dishes.json',
      'intents.json',
      'restaurants.csv',
      'restaurants.json',
    ]);
  });

  it.each(manifest)('%s matches %s', (hash, file) => {
    expect(createHash('sha256').update(read(file)).digest('hex')).toBe(hash);
  });

  it('has the expected row counts', () => {
    expect(rows('restaurants.json')).toHaveLength(120);
    expect(rows('dishes.json')).toHaveLength(3000);
    expect(rows('intents.json')).toHaveLength(40);
  });
});
