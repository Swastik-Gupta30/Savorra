import { z } from 'zod';
import { cleaned } from './inputs';
import type { CartOut, OrderOut, PreviewOut } from './outputs';

// What the web app and Genie exchange (docs/API_SPECIFICATION.md §4.7).

export const chatInput = z.strictObject({
  conversation_id: z.uuid().optional(),
  message: z.union([
    z.strictObject({ text: cleaned(1000) }),
    z.strictObject({
      /** A button on the order card. It names the exact preview the user is looking at. */
      action: z.strictObject({
        type: z.enum(['confirm', 'confirm_high_value', 'reject']),
        confirmation_id: z.string().max(200),
      }),
    }),
  ]),
});
export type ChatInput = z.output<typeof chatInput>;
export type ChatMessage = ChatInput['message'];

/** What Genie decided to do with a message. */
export type Decision = 'place' | 'ask_again' | 'act' | 'clarify' | 'refuse' | 'answer' | 'delegate';

/** A quick reply. Tapping it sends `say` as the user's next message. */
export type ChatOption = { n: number; label: string; say: string };

/** Data parts in the reply stream: `data-policy`, `data-cart` and so on. */
export type ChatData = {
  policy: { decision: Decision; reason: string; llm_calls: number };
  cart: CartOut;
  /** The order card. `second_yes` is set when an order above ₹2,000 needs another yes. */
  preview: PreviewOut & { second_yes: boolean };
  options: { options: ChatOption[] };
  order: OrderOut;
  /** Shown when Genie answers from templates because the language model is unavailable. */
  quota: { mode: 'fast' };
};

/** What a recording says. It is for the user to read and send, never sent by itself. */
export type VoiceOut = {
  /** Empty if nothing could be made of it. */
  text: string;
  /** Why the text is empty, in words for the user. */
  note: string | null;
};

/** Sent with the start of each reply. */
export type ChatMetadata = { conversation_id: string };

export const conversationOut = z.object({
  conversation_id: z.string(),
  title: z.string().nullable(),
  updated_at: z.iso.datetime(),
});
export type ConversationOut = z.output<typeof conversationOut>;
