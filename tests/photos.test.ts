import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')) as unknown;
const dishes = read('data/twiggy_genie_v1/dishes.json') as { name: string }[];
const credits = read('apps/web/src/lib/photos.json') as Record<
  string,
  { artist: string; licence: string; page: string }
>;
const kinds = [...new Set(dishes.map((d) => d.name.replace(/ \(.*$/, '')))];

describe('dish photos', () => {
  it.each(kinds)('%s has a photo in both sizes, with its credit', (dish) => {
    const slug = dish.toLowerCase().replaceAll(' ', '-');
    for (const file of [`${slug}.webp`, `${slug}-small.webp`])
      expect(existsSync(new URL(`../apps/web/public/food/${file}`, import.meta.url))).toBe(true);
    expect(credits[slug]?.page).toMatch(/^https:\/\/commons\.wikimedia\.org\//);
    expect(credits[slug]?.licence).toMatch(/^(CC BY|CC0|Public domain)/);
    // Everything but public domain has to name its photographer.
    if (credits[slug]?.licence.startsWith('CC BY'))
      expect(credits[slug].artist).not.toMatch(/^(|Unknown)$/);
  });
});
