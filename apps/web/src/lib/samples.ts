// Three real dishes and their real bills, for the sample order on the welcome page.
// `tests/samples.test.ts` compares them with the dataset.

export interface Sample {
  short: string;
  say: string;
  dish: string;
  place: string;
  minutes: number;
  item: number;
  gst: number;
  delivery: number;
  platform: number;
  total: number;
  contains: string[];
  checks: [title: string, result: string][];
}

export const SAMPLES: Sample[] = [
  {
    short: 'Kuch teekha',
    say: 'kuch teekha chahiye, 300 ke andar, 30 min mein',
    dish: 'Pani Puri',
    place: 'Urban Junction 109',
    minutes: 29,
    item: 92,
    gst: 4.6,
    delivery: 22,
    platform: 2,
    total: 120.6,
    contains: ['gluten'],
    checks: [
      ['Searched nearby', 'spicy, under ₹300, within 30 minutes'],
      ['Checked the allergens', 'lists gluten, and nothing else'],
      ['Checked the price', '₹120.60 with everything in it'],
    ],
  },
  {
    short: 'Masala dosa, jaldi',
    say: 'masala dosa, jaldi',
    dish: 'Masala Dosa',
    place: 'Sweet Corner 85',
    minutes: 22,
    item: 272,
    gst: 13.6,
    delivery: 13,
    platform: 2,
    total: 300.6,
    contains: [],
    checks: [
      ['Searched nearby', 'masala dosa, the fastest first'],
      ['Checked the allergens', 'none listed'],
      ['Checked the price', '₹300.60 with everything in it'],
    ],
  },
  {
    short: 'Meetha, no peanuts',
    say: 'kuch meetha, par peanuts se allergy hai',
    dish: 'Gulab Jamun',
    place: 'Dosa Junction 7',
    minutes: 28,
    item: 148,
    gst: 7.4,
    delivery: 22,
    platform: 2,
    total: 179.4,
    contains: ['dairy', 'gluten'],
    checks: [
      ['Searched nearby', 'desserts that list no peanut'],
      ['Checked the allergens', 'lists dairy and gluten'],
      ['Checked the price', '₹179.40 with everything in it'],
    ],
  },
];
