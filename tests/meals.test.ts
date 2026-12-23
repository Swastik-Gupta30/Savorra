import { describe, expect, it } from 'vitest';
import { readMessage } from '../packages/agent/src/reading';
import { mealAt } from '../packages/schemas/src/index';
import { OPENINGS } from '../apps/web/src/lib/meals';

describe('meal times', () => {
  it.each([
    ['05:00', 'breakfast'],
    ['10:59', 'breakfast'],
    ['11:00', 'lunch'],
    ['15:59', 'lunch'],
    ['16:00', 'snack'],
    ['19:00', 'dinner'],
    ['22:59', 'dinner'],
    ['23:00', 'late'],
    ['00:30', 'late'],
    ['04:59', 'late'],
  ])('%s in India is %s', (time, meal) =>
    expect(mealAt(new Date(`2026-12-23T${time}:00+05:30`))).toBe(meal),
  );

  it('suggests ways to begin that Genie understands without a language model', () => {
    for (const { asks } of Object.values(OPENINGS))
      for (const ask of asks) {
        const reading = readMessage(ask);
        expect(reading.unclear, ask).toEqual([]);
        const wishes = [reading.courses, reading.tags, reading.delegation, reading.spiceMin];
        expect(wishes.flat().some(Boolean), ask).toBe(true);
      }
  });
});
