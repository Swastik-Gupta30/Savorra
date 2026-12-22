import { z } from 'zod';
import type { CartOut, OrderOut } from './outputs';

/** A refusal in the user's safety log. */
export const guardrailOut = z.object({
  kind: z.string(),
  subject: z.string().nullable(),
  details: z.object({ code: z.string(), message: z.string() }),
  at: z.iso.datetime(),
});
export type GuardrailOut = z.output<typeof guardrailOut>;

/** What `GET /api/stream` sends (docs/API_SPECIFICATION.md §4.6). */
export type LiveEvent =
  | { event: 'cart.updated'; data: CartOut }
  | { event: 'order.updated'; id: number; data: OrderOut }
  | { event: 'guardrail.triggered'; data: GuardrailOut };
