import type { OrderOut } from '@twiggy/schemas';
import { describe, expect, it } from 'vitest';
import { countdown, inr, listed } from '../src/lib/format';
import { cancelSeconds, rideProgress, stageProgress } from '../src/orders/progress';
import { foodOf } from '../src/lib/dishes';

const at = (minute: number) => Date.UTC(2026, 11, 23, 8, minute);
const order = (extra: Partial<OrderOut>): OrderOut =>
  ({
    status: 'PLACED',
    placed_at: new Date(at(0)).toISOString(),
    timeline: [{ status: 'PLACED', at: new Date(at(0)).toISOString() }],
    next_status_at: new Date(at(10)).toISOString(),
    cancellable: true,
    ...extra,
  }) as OrderOut;

describe('order progress', () => {
  it('fills a stage between its start and the next one', () => {
    expect(stageProgress(order({}), at(5))).toBe(0.5);
    expect(stageProgress(order({}), at(30))).toBe(1);
    expect(stageProgress(order({ next_status_at: null }), at(0))).toBe(1);
  });
  it('moves the rider only while the food is on the way', () => {
    expect(rideProgress(order({ status: 'PREPARING' }), at(5))).toBe(0);
    expect(rideProgress(order({ status: 'OUT_FOR_DELIVERY' }), at(5))).toBe(0.5);
    expect(rideProgress(order({ status: 'DELIVERED' }), at(5))).toBe(1);
  });
  it('counts down to the moment it can no longer be cancelled', () => {
    expect(cancelSeconds(order({}), at(9))).toBe(60);
    expect(cancelSeconds(order({ cancellable: false }), at(9))).toBe(0);
  });
});

describe('words and drawings', () => {
  it('writes amounts, lists and times the way people do', () => {
    expect([inr(343), inr(300.6), inr(12000)]).toEqual(['₹343', '₹300.60', '₹12,000']);
    expect(listed(['a', 'b', 'c'], 'or')).toBe('a, b or c');
    expect(countdown(272)).toBe('4:32');
  });
  it('draws a size, or a dish with its restaurant, and nothing for an unknown dish', () => {
    expect(foodOf('Pav Bhaji (Special) from Urban Junction 109')).toEqual(foodOf('Pav Bhaji'));
    expect(foodOf('Pav Bhaji')?.kind).toBe('pair');
    expect(foodOf('Moon Soup')).toBeNull();
  });
});
