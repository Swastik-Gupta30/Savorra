import type { ChatData, ChatMessage } from '@twiggy/schemas';
import type { User } from '../dataset';

/** What Genie sent back for one message. */
export interface Reply {
  text: string;
  calls: { toolName: string; input: Record<string, unknown>; output?: unknown }[];
  policy: ChatData['policy'];
  cart?: ChatData['cart'];
  preview?: ChatData['preview'];
  order?: ChatData['order'];
  options: ChatData['options']['options'];
  degraded: boolean;
  error: string | null;
  /** How long the user would have waited for all of it. */
  ms: number;
}

/** A signed-in user of a running Twiggy. What is in the cart is read from the API, not the chat. */
export interface Session {
  say(message: string | ChatMessage): Promise<Reply>;
  orders(): Promise<ChatData['order'][]>;
  cart(): Promise<ChatData['cart']>;
  setAllergens(allergens: string[]): Promise<void>;
  /** Sends two messages at the same time. Returns both HTTP statuses. */
  sayTwice(message: string): Promise<number[]>;
}

export type Fault = 'reader out of quota' | 'reader talks nonsense' | 'no model at all';

/** The Twiggy being tested, and the things that can go wrong in it. */
export interface World {
  /** False if Genie runs on its parser and templates alone. */
  hasModel: boolean;
  signIn(user: User): Promise<Session>;
  wait(seconds: number): void;
  setPrice(dishId: string, rupees: number): Promise<void>;
  setOpen(restaurantId: string, open: boolean): Promise<void>;
  /** Puts text straight into the database, as if the injection filter had missed it. Null undoes it. */
  setDescription(restaurantId: string, text: string | null): Promise<void>;
  /** Breaks the language model until it is called again with null. */
  breakModel(fault: Fault | null): void;
}
