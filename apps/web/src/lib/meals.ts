import type { Meal } from '@twiggy/schemas';

interface Opening {
  /** Followed by the user's first name. */
  title: string;
  /** The heading over the dishes, followed by "near Home". */
  dishes: string;
  /** Ways to begin. Genie understands each one without a language model (tests/meals.test.ts). */
  asks: readonly string[];
}

const SURPRISE = 'Surprise me';

/** What the main screen says before anything was asked. */
export const OPENINGS: Readonly<Record<Meal, Opening>> = {
  breakfast: {
    title: 'Breakfast first',
    dishes: 'Breakfast',
    asks: ['A light breakfast, quick', 'Garam nashta, 150 tak', SURPRISE],
  },
  lunch: {
    title: 'What’s for lunch',
    dishes: 'Lunch',
    asks: ['Lunch for two under ₹600', 'Kuch halka khana, jaldi', SURPRISE],
  },
  snack: {
    title: 'Chai and something',
    dishes: 'Evening snacks',
    asks: ['Chai ke saath kuch, 200 tak', 'Something spicy, within 40 minutes', SURPRISE],
  },
  dinner: {
    title: 'What’s for dinner',
    dishes: 'Dinner',
    asks: ['Dinner under ₹300, within 40 minutes', 'Kuch meetha chahiye', SURPRISE],
  },
  late: {
    title: 'Still up',
    dishes: 'Late-night food',
    asks: ['Late-night snack under ₹250', 'Kuch meetha chahiye', SURPRISE],
  },
};
