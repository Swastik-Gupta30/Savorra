import { describe, expect, it } from 'vitest';
import {
  acceptsOrders,
  checkBudget,
  computeBill,
  computeEta,
  deliveryFeePaise,
  dietAllows,
  findCity,
  formatInr,
  isOpenBySchedule,
  isOvernight,
  isServiceable,
  paiseToInr,
  parseOpeningHours,
  rideMinutes,
  roadKm,
  rupeesToPaise,
  stricterDiet,
  type Diet,
  parseDiet,
} from '../src/index';

describe('money', () => {
  it('converts without float drift', () => {
    expect(rupeesToPaise(120.6)).toBe(12060);
    expect(rupeesToPaise(1.005 * 100)).toBe(10050);
    expect(paiseToInr(12060)).toBe(120.6);
    expect(formatInr(241200)).toBe('₹2,412.00');
  });
});

describe('cities and distance', () => {
  it('accepts names and aliases in any case', () => {
    expect(findCity(' bangalore ')?.name).toBe('Bengaluru');
    expect(findCity('PUNE')?.name).toBe('Pune');
    expect(findCity('Atlantis')).toBeUndefined();
  });

  it('measures road distance (1 degree of latitude is 111.195 km)', () => {
    expect(roadKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBe(144.55);
    expect(roadKm({ lat: 12, lng: 77 }, { lat: 12, lng: 77 })).toBe(0);
  });

  it('serves the same city within 16 road km', () => {
    const pune = { city: 'Pune' };
    expect(isServiceable(pune, pune, 16)).toBe(true);
    expect(isServiceable(pune, pune, 16.01)).toBe(false);
    expect(isServiceable(pune, { city: 'Mumbai' }, 1)).toBe(false);
  });
});

describe('ETA', () => {
  it('matches the worked example: 12 prep + 3 handover + 14 ride', () => {
    expect(computeEta([12], 5.33)).toEqual({
      etaMinutes: 29,
      breakdown: { prepMinutes: 12, handoverMinutes: 3, rideMinutes: 14, distanceKm: 5.33 },
    });
  });

  it('uses the slowest dish, not the sum', () => {
    expect(computeEta([10, 25, 5], 2).etaMinutes).toBe(25 + 3 + 5);
  });

  it.each([
    [0, 0],
    [0.01, 1],
    [5.2, 13], // exactly 13, must not round up to 14
    [5.21, 14],
    [15, 38],
  ])('rides %s km in %s min', (km, minutes) => expect(rideMinutes(km)).toBe(minutes));

  it('rejects an empty order', () => {
    expect(() => computeEta([], 1)).toThrow(RangeError);
  });
});

describe('bill', () => {
  it('matches the worked example at ₹120.60', () => {
    expect(computeBill([{ unitPricePaise: 9200, quantity: 1 }], 5.33)).toEqual({
      itemTotalPaise: 9200,
      gstPaise: 460,
      deliveryFeePaise: 2200,
      platformFeePaise: 200,
      totalPaise: 12060,
    });
  });

  it('adds up several lines and charges the fees once', () => {
    const bill = computeBill(
      [
        { unitPricePaise: 9200, quantity: 2 },
        { unitPricePaise: 10000, quantity: 1 },
      ],
      1,
    );
    expect(bill.itemTotalPaise).toBe(28400);
    expect(bill.totalPaise).toBe(28400 + 1420 + 1000 + 200);
  });

  it('rounds GST half up to the paisa', () => {
    expect(computeBill([{ unitPricePaise: 10, quantity: 1 }], 0).gstPaise).toBe(1);
    expect(computeBill([{ unitPricePaise: 9, quantity: 1 }], 0).gstPaise).toBe(0);
  });

  it.each([
    [0, 1000],
    [2, 1000],
    [2.01, 1300],
    [3, 1300],
    [3.01, 1600],
    [12, 4000],
    [15, 4000],
  ])('charges delivery for %s km', (km, fee) => expect(deliveryFeePaise(km)).toBe(fee));

  it('rejects an empty order', () => {
    expect(() => computeBill([], 1)).toThrow(RangeError);
  });
});

describe('budget', () => {
  it('allows a total equal to the stated budget, and nothing above it', () => {
    expect(checkBudget({ totalPaise: 30000, statedBudgetPaise: 30000 }).exceedsStatedBudget).toBe(
      false,
    );
    expect(checkBudget({ totalPaise: 30001, statedBudgetPaise: 30000 }).exceedsStatedBudget).toBe(
      true,
    );
  });

  it('asks again only above ₹2,000', () => {
    expect(checkBudget({ totalPaise: 200000 }).requiredAcknowledgements).toEqual([]);
    expect(checkBudget({ totalPaise: 200001 }).requiredAcknowledgements).toEqual([
      'HIGH_VALUE_ORDER',
    ]);
  });

  it('needs an acknowledgement above the default budget, unless a budget was stated', () => {
    const over = { totalPaise: 241200, defaultBudgetPaise: 40000 };
    expect(checkBudget(over).requiredAcknowledgements).toEqual([
      'HIGH_VALUE_ORDER',
      'OVER_DEFAULT_BUDGET',
    ]);
    expect(checkBudget({ ...over, statedBudgetPaise: 300000 })).toEqual({
      exceedsStatedBudget: false,
      requiredAcknowledgements: ['HIGH_VALUE_ORDER'],
    });
    expect(checkBudget({ totalPaise: 40000, defaultBudgetPaise: 40000 })).toEqual({
      exceedsStatedBudget: false,
      requiredAcknowledgements: [],
    });
  });
});

describe('diet', () => {
  const veg = { vegType: 'veg', jainFriendly: false } as const;
  const jain = { vegType: 'veg', jainFriendly: true } as const;
  const egg = { vegType: 'egg', jainFriendly: false } as const;
  const meat = { vegType: 'nonveg', jainFriendly: false } as const;

  it.each<[Diet, boolean, boolean, boolean, boolean]>([
    ['nonveg', true, true, true, true],
    ['eggetarian', true, true, true, false],
    ['veg', true, true, false, false],
    ['jain', false, true, false, false],
  ])('%s', (diet, ...allowed) => {
    expect([veg, jain, egg, meat].map((d) => dietAllows(diet, d))).toEqual(allowed);
  });

  it('can only get stricter', () => {
    expect(stricterDiet('veg', 'nonveg')).toBe('veg');
    expect(stricterDiet('nonveg', 'eggetarian')).toBe('eggetarian');
    expect(stricterDiet('veg', 'jain')).toBe('jain');
    expect(stricterDiet('veg', 'veg')).toBe('veg');
  });
});

describe('opening hours', () => {
  const day = parseOpeningHours('11:00-23:00');
  const night = parseOpeningHours('18:00-02:00');
  const ist = (time: string) => new Date(`2026-12-22T${time}:00+05:30`);

  it('handles normal and overnight schedules in IST', () => {
    expect([isOvernight(day), isOvernight(night)]).toEqual([false, true]);
    const open = (h: typeof day, times: string[]) => times.map((t) => isOpenBySchedule(h, ist(t)));
    expect(open(day, ['10:59', '11:00', '22:59', '23:00'])).toEqual([false, true, true, false]);
    expect(open(night, ['17:59', '18:00', '00:30', '01:59', '02:00'])).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });

  it('rejects malformed hours', () => {
    expect(() => parseOpeningHours('25:00-02:00')).toThrow('Invalid opening hours');
  });

  it('gates on is_open, and on the schedule only when asked', () => {
    const at = ist('12:00');
    expect(acceptsOrders({ isOpen: false, hours: day }, { at, enforceSchedule: false })).toBe(
      false,
    );
    expect(acceptsOrders({ isOpen: true, hours: night }, { at, enforceSchedule: false })).toBe(
      true,
    );
    expect(acceptsOrders({ isOpen: true, hours: night }, { at, enforceSchedule: true })).toBe(
      false,
    );
    expect(acceptsOrders({ isOpen: true, hours: day }, { at, enforceSchedule: true })).toBe(true);
  });
});

describe('parseDiet', () => {
  it.each([
    ['veg', 'veg', []],
    ['Vegetarian', 'veg', []],
    ['non-veg', 'nonveg', []],
    ['non_vegetarian', 'nonveg', []],
    ['egg', 'eggetarian', []],
    [' JAIN ', 'jain', []],
    ['vegan', 'veg', ['dairy', 'egg']],
  ])('%s', (text, diet, allergens) => {
    expect(parseDiet(text)).toEqual({ diet, allergens });
  });

  it('does not guess', () => {
    expect(parseDiet('keto')).toBeNull();
  });
});
