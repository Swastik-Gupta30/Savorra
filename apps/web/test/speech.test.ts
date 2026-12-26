import { expect, it } from 'vitest';
import { sentencesOf } from '../src/lib/speech';

it('reads a reply out the way a person would', () => {
  const reply =
    '**Butter Chicken** from Masala Kitchen 17: spice 3/5. Total **₹1,318.30** with GST, in about 32 min. 🛵\n\n' +
    '1. 2 × Kadai Paneer, ₹444.45, 21 min\n2. Vada Pav, ₹157.80, 20 min\n\nShall I place it?';
  expect(sentencesOf(reply)).toEqual([
    'Butter Chicken from Masala Kitchen 17: spice 3 out of 5.',
    'Total 1318.30 rupees with GST, in about 32 min.',
    '1: 2 Kadai Paneer, 444.45 rupees, 21 min',
    '2: Vada Pav, 157.80 rupees, 20 min',
    'Shall I place it?',
  ]);
});

it('says nothing for an empty reply', () => expect(sentencesOf(' \n🛵\n')).toEqual([]));
