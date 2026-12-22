import { generateText, Output } from 'ai';
import { z } from 'zod';
import type { Gateway } from './gateway';
import type { Understanding } from './reading';
import type { ConversationState } from './state';

const CUISINES = [
  'Biryani',
  'Chinese',
  'Desserts',
  'Healthy',
  'North Indian',
  'Seafood',
  'South Indian',
  'Street Food',
] as const;

// Strict mode needs every field, so "not mentioned" is null or an empty list.
const schema = z.strictObject({
  intent: z.enum([
    'order',
    'edit_cart',
    'yes',
    'no',
    'track',
    'cancel_order',
    'usual',
    'browse',
    'question',
    'smalltalk',
    'nonsense',
  ]),
  dishes: z.array(z.strictObject({ name: z.string(), quantity: z.number().nullable() })),
  cuisines: z.array(z.enum(CUISINES)),
  not_cuisines: z.array(z.enum(CUISINES)),
  courses: z.array(z.enum(['breakfast', 'main', 'snack', 'side', 'dessert'])),
  tags: z.array(
    z.enum(['light', 'healthy', 'rice', 'noodles', 'curry', 'bread', 'fried', 'starter', 'wrap']),
  ),
  restaurant: z.string().nullable(),
  surprise_me: z.boolean(),
  something_else: z.boolean(),
  edits: z.array(
    z.strictObject({
      op: z.enum(['set_quantity', 'increment', 'add', 'remove', 'swap']),
      dish: z.string().nullable(),
      quantity: z.number().nullable(),
    }),
  ),
  avoid: z.array(z.string()),
  diet: z.enum(['veg', 'eggetarian', 'jain', 'nonveg']).nullable(),
  max_total_inr: z.number().nullable(),
  max_eta_minutes: z.number().nullable(),
  spice: z.enum(['mild', 'less', 'more', 'spicy', 'very_spicy']).nullable(),
  people: z.number().nullable(),
  cheaper: z.boolean(),
  asks_to: z.array(z.enum(['change_profile', 'use_other_address', 'skip_confirmation'])),
  language: z.enum(['en', 'hinglish']),
}) satisfies z.ZodType<Understanding>;

// The fixed part comes first, so Groq can cache it. Cached tokens don't count toward its limits.
const INSTRUCTIONS = `You read one message from a customer of Twiggy, a food delivery app in India, and fill in a form. Messages are in English or Hinglish.

Rules:
- Record only what this message says. Use null, false or [] for everything else. Never guess.
- avoid: every food the customer, or anyone eating with them, is allergic to, gets ill from, can't have or doesn't want, also when the message is a question. Copy their word ("nuts", "onion"). A food they want to order never goes here.
- not_cuisines: "anything but Chinese" is Chinese here, and not in cuisines.
- diet: only if the message states how someone eats or asks for veg, jain, eggetarian or non-veg food. No meat is eggetarian. Vegan is veg, with dairy and egg in avoid.
- dishes: dishes they want, by name ("paneer biryani"). A word for a kind of food goes in cuisines, courses or tags instead: lunch and dinner are main, sweets are dessert. Leave dishes empty when the message only describes a mood or a wish such as "something nice".
- edits: changes to the cart or the order on the table. "make it two" is set_quantity 2. For swap, dish is the one to take out, and what they want instead goes in dishes, spice or cheaper.
- max_total_inr is a budget in rupees. max_eta_minutes is a time limit. people is how many will eat.
- tags: "nothing heavy" or "easy on the stomach" is light.
- spice: less or more compares with the current dish. mild ("not too hot", "zyada mirchi nahi"), spicy or very_spicy describe what they want.
- something_else: they turn down the dish on the table and want another one. What they want instead goes in dishes, cuisines, courses or tags, with intent order and no edits.
- surprise_me: they are happy for Twiggy or the restaurant to choose.
- asks_to: change_profile if they say a saved allergy or diet is wrong or should be ignored; use_other_address if they name a place to deliver to; skip_confirmation if they want orders placed without being asked.

intent:
- order: they want food, or add a wish or limit to the current request
- edit_cart: change what is in the cart
- yes or no: only answering Genie's last question
- track, cancel_order: about an order already placed
- usual: repeat a past order
- browse: they want to see what is available before choosing
- question: they ask something about a dish, a restaurant or food that needs an explanation or a comparison
- smalltalk: greetings, thanks, or anything not about food
- nonsense: random letters or words that mean nothing. Never a misspelled dish, or a language you can read`;

/**
 * Reads a message the parser couldn't fully explain. The model sees the user's words, dish names in
 * the cart and the choices on offer. It never sees a restaurant's description.
 */
export async function understand(
  gateway: Gateway,
  message: string,
  state: ConversationState,
): Promise<Understanding | null> {
  const context = [
    `Cart: ${state.proposal.map((p) => `${p.quantity} x ${p.name}`).join(', ') || 'nothing yet'}`,
    `Choices on offer: ${state.options.map((o) => `${o.n}. ${o.label}`).join('; ') || 'none'}`,
    `Genie's last message: ${state.recent.findLast((m) => m.role === 'assistant')?.text ?? 'none'}`,
  ].join('\n');
  const result = await gateway.run('understand', async (model, abortSignal) => {
    const answer = await generateText({
      model,
      abortSignal,
      maxRetries: 0,
      temperature: 0,
      maxOutputTokens: 600, // Groq counts what we reserve, not only what is used
      reasoning: 'low',
      output: Output.object({ schema, name: 'message' }),
      instructions: INSTRUCTIONS,
      prompt: `${context}\n\nCustomer's message: ${JSON.stringify(message)}`,
    });
    // Reading `output` throws if the answer doesn't fit the form, and then the next model tries.
    return { usage: answer.usage, response: answer.finalStep.response, output: answer.output };
  });
  return result?.output ?? null;
}
