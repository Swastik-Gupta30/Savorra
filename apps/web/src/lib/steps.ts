import { capital, inr, listed, readable, toYou } from './format';
import type { Step } from './turns';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const words = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const amount = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/** "masala dosa under ₹400 within 30 min, no peanut" */
function looksFor(input: Step['input']): string {
  const what =
    text(input.query) ||
    listed([...words(input.tags), ...words(input.cuisine), ...words(input.course)].map(readable)) ||
    'food';
  const total = amount(input.max_total_inr);
  const minutes = amount(input.max_eta_minutes);
  const avoid = words(input.exclude_allergens).map(readable);
  return [
    what,
    total === null ? '' : ` under ${inr(total)}`,
    minutes === null ? '' : ` within ${minutes} min`,
    avoid.length === 0 ? '' : `, no ${listed(avoid, 'or')}`,
  ].join('');
}

type Describe = (input: Step['input']) => [running: string, done: string];

const TITLES: Record<Step['tool'], Describe> = {
  search_restaurants: (i) => [`Looking for ${looksFor(i)}`, `Looked for ${looksFor(i)}`],
  get_menu: () => ['Reading the menu', 'Read the menu'],
  get_profile: () => ['Checking your profile', 'Checked your profile'],
  add_to_cart: () => ['Adding it to your cart', 'Added to your cart'],
  update_cart_item: (i) =>
    i.quantity === 0
      ? ['Taking it out of your cart', 'Took it out of your cart']
      : ['Changing how many', `Changed it to ${String(i.quantity)}`],
  clear_cart: () => ['Emptying your cart', 'Emptied your cart'],
  view_cart: () => ['Looking at your cart', 'Looked at your cart'],
  preview_order: () => ['Checking the price and safety', 'Checked the price and safety'],
  place_order: () => ['Placing your order', 'Placed your order'],
  track_order: () => ['Finding your order', 'Found your order'],
  cancel_order: () => ['Cancelling your order', 'Cancelled your order'],
  list_orders: () => ['Looking through your orders', 'Looked through your orders'],
};

export interface StepText {
  title: string;
  result: string;
  state: 'running' | 'done' | 'refused';
}

/** What a tool call did, in words anyone understands. */
export function describeStep({ tool, input, output }: Step): StepText {
  const [running, done] = TITLES[tool]?.(input) ?? [capital(readable(tool)), readable(tool)];
  if (!output) return { title: running, result: '', state: 'running' };
  if (output.refused)
    return { title: running, result: toYou(output.summary ?? ''), state: 'refused' };
  const result = firstSentence(output.summary ?? '');
  return {
    title: done,
    result: toYou(tool === 'get_menu' ? menuFor(result) : result),
    state: 'done',
  };
}

/** "17 dishes safe for this user, 8 not safe" becomes "17 dishes you can eat, 8 left out". */
const menuFor = (menu: string): string =>
  menu.replace(/ safe for this user(?:, (\d+) not safe)?/, (_, left?: string) =>
    left && left !== '0' ? ' you can eat, ' + left + ' left out' : ' you can eat',
  );

/** Up to the first full stop that ends a sentence, not the one in "₹300.60". */
const firstSentence = (summary: string): string =>
  (/^.*?[.!?](?=\s|$)/s.exec(summary)?.[0] ?? summary).replace(/\.$/, '');

export const totalMs = (steps: readonly Step[]): number =>
  steps.reduce((sum, step) => sum + (step.output?.ms ?? 0), 0);

export const duration = (ms: number): string =>
  ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
