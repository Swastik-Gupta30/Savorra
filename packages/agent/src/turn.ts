import type {
  CartOut,
  ChatData,
  Decision,
  Meal,
  OrderOut,
  PreviewOut,
  ToolName,
} from '@twiggy/schemas';
import type { Gateway } from './gateway';
import type { Reading } from './reading';
import type { ConversationState, Ledger, Option, Pick, Question } from './state';
import type { Answer, Input, Refusal, ToolBox } from './tools';
import { inr, listed } from './words';

/** Everything one turn works with. `state` is this turn's own copy, saved when it ends. */
export interface Turn {
  message: string;
  /** Which meal it is now, for suggestions. */
  meal: Meal;
  state: ConversationState;
  reading: Reading;
  tools: ToolBox;
  gateway: Gateway;
  /** Genie chose the dish in the cart itself, from a wish such as "something spicy". */
  ownIdea: boolean;
  /** What was just done, said before the order: "I swapped ...". */
  opening: string[];
  /** Said after it, whatever happens, such as words Genie didn't understand. */
  notes: string[];
  /** The cart as last seen this turn. Undefined until someone looks. */
  cart: CartOut | null | undefined;
}

/** What the language model may say. Every number in its reply must come from here. */
export type Facts = Record<string, unknown>;

/** The result of a turn, before it is put into words. */
export interface Outcome {
  decision?: Decision;
  reason?: string;
  /** The reply, ready to send. Always complete: it works without a language model. */
  say: string;
  /** Set when a language model may phrase the reply more warmly. */
  facts?: Facts;
  /** Words that must survive the rephrasing, such as the total. */
  mustSay?: string[];
  options?: Option[];
  question?: Question | null;
  preview?: ChatData['preview'];
  order?: OrderOut;
}

export const hinglish = (t: Turn): boolean => t.state.language === 'hinglish';
/** Picks the wording for the user's language. */
export const say = (t: Turn, en: string, hi: string): string => (hinglish(t) ? hi : en);

/** "Dosa and idli", or "dosa aur idli". */
export const both = (t: Turn, items: readonly string[]): string =>
  listed(items, say(t, 'and', 'aur'));

export const call = <N extends ToolName>(
  t: Turn,
  name: N,
  input: Input<N>,
  ledger: Ledger = t.state.ledger,
): Promise<Answer<N>> => t.tools.call(name, input, ledger);

/** Runs a cart tool and remembers the cart it returns. */
export async function changeCart<N extends 'add_to_cart' | 'update_cart_item' | 'clear_cart'>(
  t: Turn,
  name: N,
  input: Input<N>,
): Promise<Refusal | null> {
  // Any change ends the preview on the server, so the old card can no longer be confirmed.
  t.state.preview = null;
  const answer = await call(t, name, input);
  if (!answer.ok) return answer;
  t.cart = answer.data as CartOut;
  return null;
}

export async function viewCart(t: Turn): Promise<CartOut | null> {
  if (t.cart === undefined) {
    const answer = await call(t, 'view_cart', {});
    t.cart = answer.ok && answer.data.items.length > 0 ? answer.data : null;
  }
  return t.cart && t.cart.items.length > 0 ? t.cart : null;
}

/** Prices the cart with everything the user asked for, and remembers the confirmation. */
export async function previewCart(
  t: Turn,
  ledger: Ledger = t.state.ledger,
): Promise<Answer<'preview_order'>> {
  const answer = await call(t, 'preview_order', {}, ledger);
  t.state.preview = answer.ok
    ? {
        confirmationId: answer.data.confirmation_id,
        totalInr: answer.data.bill.total_inr,
        etaMinutes: answer.data.eta_minutes,
        acknowledgements: answer.data.required_acknowledgements,
        askedTwice: false,
      }
    : null;
  return answer;
}

export const card = (preview: PreviewOut, secondYes = false): ChatData['preview'] => ({
  ...preview,
  second_yes: secondYes,
});

/** A refusal nothing else explains better. The server's messages are written for assistants. */
export const refused = ({ message }: Refusal, question: Question | null = null): Outcome => ({
  decision: 'refuse',
  reason: 'The shop refused this',
  say: message
    .replaceAll('this user', 'you')
    .replace('The user has', 'You have')
    .replaceAll(/ \((?:profile|request)\)/g, ''),
  question,
});

export const optionList = (options: readonly Option[]): string =>
  options.map((o) => `${o.n}. ${o.label}`).join('\n');

/** Numbers the choices from 1, the way the user will refer to them. */
export const numbered = (options: readonly Omit<Option, 'n'>[]): Option[] =>
  options.map((option, i) => ({ n: i + 1, ...option }));

export const sayPick = (p: Pick): string => `${p.name} from ${p.restaurant}`;

export const priced = (p: Pick, totalInr: number, etaMinutes: number): string =>
  `${p.quantity > 1 ? `${p.quantity} × ` : ''}${sayPick(p)}, ${inr(totalInr)}, ${etaMinutes} min`;
