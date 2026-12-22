import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  dueTransitions,
  etaMinutesRemaining,
  isCancellable,
  nextStatus,
  nextTransitionAt,
  similarity,
} from '../src/index';

const T0 = new Date('2026-12-23T08:00:00Z');
const after = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
// Pani Puri from R109: 12 min prep, 3 min handover, 14 min ride.
const timing = { etaMinutes: 29, distanceKm: 5.33 };
const placed = {
  ...timing,
  status: 'PLACED' as const,
  nextTransitionAt: nextTransitionAt('PLACED', T0, timing, 20),
};

describe('order lifecycle', () => {
  it('delivers the demo order in 156 seconds at 20x', () => {
    const { transitions, status, nextTransitionAt: next } = dueTransitions(placed, after(3600), 20);
    expect(transitions.map((t) => [t.to, (t.at.getTime() - T0.getTime()) / 1000])).toEqual([
      ['ACCEPTED', 30],
      ['PREPARING', 75],
      ['OUT_FOR_DELIVERY', 105],
      ['DELIVERED', 156],
    ]);
    expect(status).toBe('DELIVERED');
    expect(next).toBeNull();
  });

  it.each([1, 20, 1000])('keeps orders cancellable for at least 75 seconds at %dx', (scale) => {
    const order = { ...placed, nextTransitionAt: nextTransitionAt('PLACED', T0, timing, scale) };
    expect(isCancellable(dueTransitions(order, after(74.9), scale).status)).toBe(true);
  });

  it('gives the same result whether checked often or once', () => {
    let order: Parameters<typeof dueTransitions>[0] = placed;
    const seen = [];
    for (let s = 0; s <= 200; s += 7) {
      const step = dueTransitions(order, after(s), 20);
      seen.push(...step.transitions);
      order = { ...order, ...step };
    }
    expect(seen).toEqual(dueTransitions(placed, after(200), 20).transitions);
  });

  it('does nothing before the first step is due', () => {
    expect(dueTransitions(placed, after(29), 20)).toEqual({
      transitions: [],
      status: 'PLACED',
      nextTransitionAt: after(30),
    });
  });

  it('counts the remaining minutes down from the ETA to zero', () => {
    const remaining = (s: number) => {
      const { status, nextTransitionAt: next } = dueTransitions(placed, after(s), 20);
      return etaMinutesRemaining({ ...timing, status, nextTransitionAt: next }, after(s), 20);
    };
    expect([0, 30, 75, 90, 105, 130, 156].map(remaining)).toEqual([29, 28, 27, 22, 17, 9, 0]);
  });

  it('spends at least 3 minutes preparing', () => {
    const quick = { etaMinutes: 21, distanceKm: 5.33 }; // 4 min prep
    expect(nextTransitionAt('PREPARING', T0, quick, 1)).toEqual(after(180));
  });

  it('knows which statuses are final and which can be cancelled', () => {
    expect(ORDER_STATUSES.filter((s) => nextStatus(s) === null)).toEqual([
      'DELIVERED',
      'CANCELLED',
    ]);
    expect(ORDER_STATUSES.filter(isCancellable)).toEqual(['PLACED', 'ACCEPTED']);
    expect(nextTransitionAt('CANCELLED', T0, timing, 20)).toBeNull();
  });
});

describe('similarity', () => {
  // Expected values come from Postgres: SELECT similarity(a, b).
  it.each([
    ['Spice House 7', 'Spice House 64', 0.7058824],
    ['chicken', 'chiken', 0.5],
    ['Paneer Biryani', 'paneer biryani', 1],
    ['pizza', 'Pani Puri', 0.0714286],
    ['', 'dosa', 0],
    ['', '', 0],
  ])('%s / %s', (a, b, expected) => {
    expect(similarity(a, b)).toBeCloseTo(expected, 5);
  });
});
