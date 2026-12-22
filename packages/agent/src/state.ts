import type { ChatOption } from '@twiggy/schemas';
import type { Course, Diet, DishRequest } from '@twiggy/domain/lexicon';
import type { Reading } from './reading';

/** What the user has asked for so far. The server adds their profile to every rule here. */
export interface Ledger {
  // Safety. These only ever get stricter, and last for the whole conversation.
  diet: Diet | null;
  avoid: string[];
  // This order only.
  maxTotalInr: number | null;
  maxEtaMinutes: number | null;
  spiceMin: number | null;
  spiceMax: number | null;
  quick: boolean;
  cheapest: boolean;
  dishes: DishRequest[];
  cuisines: string[];
  /** "Anything but Chinese". */
  notCuisines: string[];
  courses: Course[];
  tags: string[];
  /** The user asked for non-vegetarian food. */
  nonVeg: boolean;
  /** As the user wrote it, or an id once they picked one. */
  restaurant: string | null;
  /** "Surprise me", or whatever the restaurant recommends. */
  surprise: boolean;
  quantity: number | null;
}

/** A dish Genie can put in the cart. */
export interface Pick {
  dishId: string;
  name: string;
  restaurantId: string;
  restaurant: string;
  quantity: number;
}

/** A numbered choice Genie offered: "the second one" and a tap both lead back to it. */
export interface Option extends ChatOption {
  pick?: Pick;
  /** The restaurant this option stands for, when Genie asked which one was meant. */
  restaurantId?: string;
  /** The cart line this option stands for, when Genie asked which one an edit was about. */
  line?: { dishId: string; wish: Partial<Reading> };
  /** Add it to the cart, next to what is there, instead of replacing Genie's suggestion. */
  extra?: true;
  /** Choosing it means accepting a higher budget or a longer wait. */
  maxTotalInr?: number;
  maxEtaMinutes?: number;
}

/** The one thing Genie is waiting to hear. While this is set, "yes" answers it and never orders. */
export type Question =
  | { about: 'food' | 'choice' | 'change' | 'avoid' | 'open' }
  | { about: 'replace_cart'; picks: Pick[] }
  | { about: 'raise_budget'; maxTotalInr: number; dishId: string; quantity: number };

export interface PendingPreview {
  confirmationId: string;
  totalInr: number;
  etaMinutes: number;
  acknowledgements: ('HIGH_VALUE_ORDER' | 'OVER_DEFAULT_BUDGET')[];
  /** Genie has asked for the second yes that orders above ₹2,000 need. */
  askedTwice: boolean;
}

/** Everything Genie remembers. The cart itself lives on the server. */
export interface ConversationState {
  v: 1;
  turn: number;
  language: 'en' | 'hinglish';
  ledger: Ledger;
  question: Question | null;
  options: Option[];
  /** The order card a "yes" would place. */
  preview: PendingPreview | null;
  /** What Genie itself put in the cart, so it may swap it when the user changes their mind. */
  proposal: Pick[];
  /** Dishes already suggested for this request, so "something else" is really something else. */
  seen: string[];
  /** What "make it two" refers to. */
  lastDishId: string | null;
  orderCode: string | null;
  /** The last few messages, for replies and open questions. */
  recent: { role: 'user' | 'assistant'; text: string }[];
}

export const emptyOrder = (): Omit<Ledger, 'diet' | 'avoid'> => ({
  maxTotalInr: null,
  maxEtaMinutes: null,
  spiceMin: null,
  spiceMax: null,
  quick: false,
  cheapest: false,
  notCuisines: [],
  quantity: null,
  ...anyFood(),
});

export const anyFood = () => ({
  dishes: [],
  cuisines: [],
  courses: [],
  tags: [],
  nonVeg: false,
  restaurant: null,
  surprise: false,
});

export const newState = (): ConversationState => ({
  v: 1,
  turn: 0,
  language: 'en',
  ledger: { diet: null, avoid: [], ...emptyOrder() },
  question: null,
  options: [],
  preview: null,
  proposal: [],
  seen: [],
  lastDishId: null,
  orderCode: null,
  recent: [],
});

/** Continues a saved conversation. Anything we can't read starts fresh. */
export function loadState(saved: unknown): ConversationState {
  const state = saved as Partial<ConversationState> | null;
  return state?.v === 1 ? { ...newState(), ...state } : newState();
}

/** Has the user said anything about what they want to eat? */
export const hasAnchor = (l: Ledger): boolean =>
  l.dishes.length + l.cuisines.length + l.courses.length + l.tags.length > 0 ||
  l.nonVeg ||
  l.restaurant !== null ||
  l.surprise ||
  l.quick ||
  l.cheapest ||
  l.spiceMin !== null ||
  l.spiceMax !== null;
