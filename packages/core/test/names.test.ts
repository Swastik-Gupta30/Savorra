import { describe, expect, it } from 'vitest';
import { findRestaurantName, nameNote, type NamedPlace } from '../src/names';

const place = (id: string, name: string, city = 'Bengaluru', accepting = true): NamedPlace => ({
  id,
  name,
  city,
  accepting,
});
const PLACES = [
  place('R007', 'Dosa Junction 7'),
  place('R013', 'Spice Junction 13', 'Bengaluru', false),
  place('R064', 'Spice House 64'),
  place('R079', 'Spice Kitchen 79'),
  place('R094', 'Spice House 94', 'Pune'),
  place('R101', 'Masala Kitchen 101'),
];
const find = (query: string, stated: string | null = null) =>
  findRestaurantName(query, 'Bengaluru', PLACES, stated);

describe('findRestaurantName', () => {
  it.each([
    ['Spice House 64', 'R064', ''],
    ['paneer from spice-house 64, please', 'R064', 'paneer from , please'],
    ['Masala Kitchen', 'R101', ''], // the only one here with that name
    ['menu of r079', 'R079', 'menu of'],
  ])('recognizes %s', (query, id, rest) => {
    const result = find(query);
    expect(result?.hit?.id).toBe(id);
    expect(result?.rest.trim().replace(/\s+/g, ' ')).toBe(rest);
  });

  it('never picks a restaurant with a different number', () => {
    const result = find('Spice House 7');
    expect(result?.hit).toBeNull();
    expect(result?.matches.map((m) => [m.restaurant_id, m.exact, m.orderable])).toEqual([
      ['R007', false, true], // the same number
      ['R064', false, true],
      ['R079', false, true],
    ]);
    expect(nameNote(result!, 'Bengaluru')).toBe(
      'No restaurant is named "Spice House 7" in Bengaluru. Closest: Dosa Junction 7 (R007), ' +
        'Spice House 64 (R064), Spice Kitchen 79 (R079). Ask the user which one they mean.',
    );
  });

  it('explains closed places and places in other cities', () => {
    const closed = find('Spice Junction 13');
    expect(closed?.matches[0]).toMatchObject({ exact: true, orderable: false, reason: 'closed' });
    expect(nameNote(closed!, 'Bengaluru')).toBe('Spice Junction 13 is closed right now.');
    const far = find('Spice House 94');
    expect(far?.hit).toBeNull();
    expect(far?.matches[0]).toMatchObject({ restaurant_id: 'R094', reason: 'other city' });
    expect(nameNote(far!, 'Bengaluru')).toMatch(/^Spice House 94 is in Pune/);
  });

  it.each(['masala dosa', 'spice', 'from the kitchen', 'under 300', ''])(
    'does not see a name in "%s"',
    (query) => {
      expect(find(query)).toBeNull();
    },
  );

  it('uses a name given after "from", even when nothing is similar', () => {
    expect(find('pasta from Luigi', 'luigi')).toMatchObject({
      wanted: 'Luigi',
      hit: null,
      matches: [],
    });
  });
});
