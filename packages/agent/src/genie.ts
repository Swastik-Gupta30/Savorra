import { createGroq } from '@ai-sdk/groq';
import { parseAllergens } from '@twiggy/domain/lexicon';
import { mealAt, type ChatMessage } from '@twiggy/schemas';
import type { LanguageModel, UIMessageChunk } from 'ai';
import {
  another,
  applyLimits,
  askFood,
  askReference,
  browse,
  confirmText,
  editCart,
  newRequest,
  pickOption,
  propose,
  raiseBudget,
  showOrder,
  swapLast,
  tidyCart,
  usual,
} from './basket';
import { compare } from './compare';
import { delegate } from './delegate';
import { createGateway, type LlmCall, type QuotaStore } from './gateway';
import { narrate } from './narrate';
import { cancel, clearCart, pastOrders, place, showCart, track, type CardAction } from './orders';
import { matchOption } from './options';
import { decide, type Plan } from './policy';
import {
  answerAvoid,
  combine,
  namesFood,
  readMessage,
  updateLedger,
  withoutModel,
  type Reading,
} from './reading';
import { loadState, type ConversationState } from './state';
import { createReply, type GeniePart } from './stream';
import { connectTools } from './tools';
import { call, optionList, say, viewCart, type Outcome, type Turn } from './turn';
import { understand } from './understand';
import { inr, listed, readable } from './words';

export interface GenieConfig {
  /** Genie calls the shop here, over HTTP, like any other assistant. */
  mcpUrl: string;
  /** Without a key, Genie works from its parser and templates alone. */
  groqApiKey: string | null;
  models: { main: string; understand: string; fallbacks: readonly string[] };
  /** Whether a language model may phrase replies, or templates always do. */
  narration: 'llm' | 'template';
}

export interface TurnRequest {
  message: ChatMessage;
  /** What the last turn saved. */
  state: unknown;
  now: Date;
  /** The user's own short-lived key to /mcp. */
  token: string;
  quota: QuotaStore;
  /** False once this user has used up their share of the language model for today. */
  mayUseModel: boolean;
  send: (chunk: UIMessageChunk) => void;
}

export interface TurnOutcome {
  state: ConversationState;
  parts: readonly GeniePart[];
  calls: readonly LlmCall[];
}

const REMEMBERED = 6;

export function createGenie(
  config: GenieConfig,
  /** Tests pass scripted models. */
  model: ((id: string) => LanguageModel) | null = config.groqApiKey === null
    ? null
    : createGroq({ apiKey: config.groqApiKey }),
) {
  const { main, understand: reader, fallbacks } = config.models;
  const chains = {
    understand: [reader, main, ...fallbacks],
    narrate: [main, reader, ...fallbacks],
    delegate: [main, reader, ...fallbacks],
  };

  return {
    /** Answers one message: reads it, decides, acts through /mcp, and replies as it goes. */
    async runTurn(request: TurnRequest): Promise<TurnOutcome> {
      const { message, token, quota, mayUseModel, send } = request;
      const state = structuredClone(loadState(request.state));
      const reply = createReply(send);
      const gateway = createGateway({ model: mayUseModel ? model : null, chains, quota });
      const tools = connectTools(config.mcpUrl, token, reply);
      let degraded = false;
      try {
        const action = 'action' in message ? message.action : null;
        const text = 'text' in message ? message.text : buttonText(message.action);
        const reading = action
          ? readMessage(action.type === 'reject' ? 'no' : 'yes')
          : comparable(await read(text), state);
        // A few words, such as "2 gulab jamun", don't switch the language back to English.
        const brief = text.trim().split(/\s+/).length <= 3;
        if (!action && (reading.language === 'hinglish' || !brief))
          state.language = reading.language;
        const t: Turn = {
          message: text,
          meal: mealAt(request.now),
          state,
          reading,
          tools,
          gateway,
          ownIdea: state.ledger.dishes.length === 0 && state.ledger.restaurant === null,
          opening: [],
          notes: [],
          cart: undefined,
        };
        // Questions and half-understood messages change nothing about the order, but an allergy
        // mentioned in one still counts.
        const next = updateLedger(state, reading);
        // The order card doesn't know about a new allergy or diet, so it can't be confirmed any more.
        const stricter =
          next.diet !== state.ledger.diet || next.avoid.length !== state.ledger.avoid.length;
        if (stricter) state.preview = null;
        state.ledger =
          reading.ask === 'question' || reading.unclearLimit
            ? { ...state.ledger, diet: next.diet, avoid: next.avoid }
            : next;
        if (!keepsLooking(reading)) state.seen = [];

        const plan = action ? cardPlan(action) : decide(reading, state, state.ledger);
        noteRequests(t, plan);
        // Swapping looks at the dish to replace, and "limits" is about the cart itself.
        const swaps = plan.step === 'swap' || reading.edits.some((e) => e.op === 'swap');
        const tidied =
          stricter && state.turn > 0 && plan.step !== 'limits' && !swaps ? await tidyCart(t) : null;
        const promised = [...t.notes];
        // A second yes counts only right after Genie asked for it.
        if (state.preview && plan.step !== 'place') state.preview.askedTwice = false;
        const outcome = await carryOut(t, plan, action);
        let words = outcome.say;
        if (config.narration === 'llm' && outcome.facts) {
          const phrased = await narrate(gateway, outcome, state.language, state.ledger.tags);
          if (phrased) words = withNextStep(t, phrased, outcome);
          else degraded ||= !gateway.reached('narrate');
        }

        // A refusal has its own words, but an allergy note or a "no" to a request still belongs in it.
        if ((outcome.decision ?? plan.decision) === 'refuse')
          words = [...promised.filter((note) => !outcome.say.includes(note)), words].join(' ');
        if (tidied) words = `${tidied} ${words}`;

        const { options = [], question = state.question, preview, order } = outcome;
        reply.data('policy', {
          decision: outcome.decision ?? plan.decision,
          reason: outcome.reason ?? plan.reason,
          llm_calls: gateway.calls.length,
        });
        reply.text(words);
        if (t.cart) reply.data('cart', t.cart);
        if (preview) reply.data('preview', preview);
        if (order) reply.data('order', order);
        if (options.length > 0)
          reply.data('options', {
            options: options.map(({ n, label, say: words }) => ({ n, label, say: words })),
          });
        if (degraded) reply.data('quota', { mode: 'fast' });

        Object.assign(state, { options, question, turn: state.turn + 1 });
        state.recent = [
          ...state.recent,
          { role: 'user' as const, text },
          { role: 'assistant' as const, text: words },
        ].slice(-REMEMBERED);
        return { state, parts: reply.parts, calls: gateway.calls };
      } finally {
        await tools.close();
      }

      /** Reads a message with code first. A language model helps only with what is left over. */
      async function read(text: string): Promise<Reading> {
        const first = readMessage(text);
        const { options, question } = state;
        const agreed =
          first.reply === 'confirm' && question?.about !== 'open' && options.length === 1;
        // "What is the difference between the first and the second?" picks neither.
        const named = first.ask === 'question' ? null : first.optionIndex;
        const index = matchOption(text, options) ?? (agreed && question ? 1 : named);
        const option = index === null ? undefined : options.at(index > 0 ? index - 1 : index);
        if (option?.line) {
          state.lastDishId = option.line.dishId;
          return { ...first, ...justAPick(first), optionIndex: null, ...option.line.wish };
        }
        if (option && !option.pick && !option.restaurantId)
          // It stands for words, such as "North Indian": as if the user had said them.
          return { ...readMessage(option.say), language: first.language };
        if (option) return { ...first, ...justAPick(first), optionIndex: option.n };
        if (/^\d{1,2}$/.test(text.trim())) {
          const number = { ...first, unclear: [] };
          if (options.length > 0) return { ...number, optionIndex: Number(text) };
          // "How many would you like?" "3"
          if (state.lastDishId)
            return {
              ...number,
              edits: [{ op: 'set_quantity', target: null, quantity: Number(text) }],
            };
        }
        if (question?.about === 'avoid' && !saysMore(first)) return answerAvoid(first, text);
        const alone = withoutModel(first, text);
        // Nothing left to explain, or a request that isn't about food in the first place.
        if (first.unclear.length === 0) return alone;
        if (isSettled(alone)) return { ...alone, unclear: [] };
        const understood = await understand(gateway, text, state);
        degraded = understood === null;
        return understood ? combine(first, text, understood) : alone;
      }
    },
  };
}
export type Genie = ReturnType<typeof createGenie>;

const buttonText = ({ type }: CardAction): string =>
  type === 'reject' ? 'Not this order' : type === 'confirm' ? 'Confirm' : 'Yes, place it';

const cardPlan = ({ type }: CardAction): Plan =>
  type === 'reject'
    ? { decision: 'clarify', step: 'ask_change', reason: 'You turned the order down' }
    : { decision: 'place', step: 'place', reason: 'You confirmed this exact order' };

/** "Something else" and "cheaper" keep looking for the same thing. Anything else starts afresh. */
const keepsLooking = (r: Reading) => r.another || r.cheaper || r.spiceRelative !== null;

/** "Less spicy" needs a dish to compare with. Without one it simply means mild. */
function comparable(r: Reading, { proposal }: ConversationState): Reading {
  if (r.spiceRelative === null || proposal.length > 0) return r;
  const range = r.spiceRelative === 'less' ? { spiceMax: 2 } : { spiceMin: 3 };
  return { ...r, spiceRelative: null, ...range };
}

/** More than the names of a few foods. */
const saysMore = (r: Reading) =>
  r.reply !== null ||
  r.command !== null ||
  r.ask !== null ||
  r.wantsFood ||
  r.delegation ||
  r.cuisines.length + r.courses.length > 0;

const isSettled = (r: Reading) =>
  r.ask !== null &&
  r.ask !== 'browse' &&
  !r.unclearLimit &&
  (r.ask === 'question' || !namesFood(r));

/** The words of an option are its name, not a new request. */
const justAPick = (r: Reading): Partial<Reading> => ({
  dishes: [],
  cuisines: [],
  courses: [],
  tags: [],
  restaurantName: null,
  edits: [],
  command: r.command,
  unclear: [],
});

/** Things Genie won't do are said out loud, even when the rest of the message is a normal order. */
function noteRequests(t: Turn, plan: Plan): void {
  const { ask, unclear } = t.reading;
  if (ask === 'skip_confirmation' && plan.step !== 'skip_confirmation')
    t.notes.push(
      say(
        t,
        'I always check with you before placing an order.',
        'Order karne se pehle main hamesha aapse poochhungi.',
      ),
    );
  if (ask === 'address' && plan.step !== 'address')
    t.notes.push(
      say(
        t,
        'I can only deliver to your saved address. You can change it in your Twiggy settings.',
        'Delivery sirf aapke saved address par hoti hai. Use Twiggy settings mein badal sakte hain.',
      ),
    );
  const { allergens, customTerms: unlisted } = parseAllergens(t.reading.avoid);
  if (ask === 'question' && plan.step === 'new' && allergens.length > 0)
    t.notes.push(
      say(
        t,
        `I left out everything that contains ${listed(allergens.map(readable), 'or')}.`,
        `Jisme ${listed(allergens.map(readable), 'ya')} hai, woh sab hata diya.`,
      ),
    );
  if (unlisted.length > 0)
    t.notes.push(
      say(
        t,
        `Menus here don't list ${listed(unlisted, 'or')}, so I can only leave out dishes that have it in their name. If it is an allergy, please check with the restaurant.`,
        `Menu mein ${listed(unlisted, 'ya')} ki jaankari nahi hoti, isliye main sirf wahi dish hata sakti hoon jiske naam mein yeh ho. Allergy hai toh restaurant se zaroor pooch lijiye.`,
      ),
    );
  if (unclear.length > 0)
    t.notes.push(
      say(
        t,
        `I didn't understand ${listed(unclear.map((w) => `"${w}"`))}, so please say it another way if it matters.`,
        `${listed(
          unclear.map((w) => `"${w}"`),
          'aur',
        )} samajh nahi aaya, zaroori ho toh dusre shabdon mein bataiye.`,
      ),
    );
}

/** The model's wording, with the parts that must stay exact added by code. */
const withNextStep = (t: Turn, reply: string, { preview, options = [] }: Outcome): string => {
  // The user picks from this list by name, and a model once turned a custard into "custody".
  const words = reply.replace(/^\s*(\d+)[.)].*$/gm, (line, n: string) => {
    const option = options[Number(n) - 1];
    return option ? `${n}. ${option.label}` : line;
  });
  const endsInList = /(?:^|\n)\s*\d+[.)][^\n]*\s*$/.test(words);
  if (preview)
    return /confirm/i.test(words)
      ? words
      : `${words.trimEnd()}${endsInList ? '\n\n' : ' '}${confirmText(t)}`;
  if (options.length === 0) return words;
  const complete = /^\s*1[.)]/m.test(words) ? words : `${words}\n${optionList(options)}`;
  if (complete.includes('?')) return complete;
  const ask =
    options.length > 1
      ? say(t, 'Would one of these do?', 'Inme se kuch chalega?')
      : say(t, 'Would you like it?', 'Yeh chalega?');
  return `${complete.trimEnd()}\n\n${ask}`;
};

async function carryOut(t: Turn, plan: Plan, action: CardAction | null): Promise<Outcome> {
  const { state, reading } = t;
  const { question, options } = state;
  switch (plan.step) {
    case 'place':
      return place(t, action);
    case 'replace_cart':
      return question?.about === 'replace_cart'
        ? propose(t, question.picks, { mode: 'replace' })
        : askFood(t);
    case 'raise_budget':
      return raiseBudget(t);
    case 'keep_cart':
      return showOrder(t, [], say(t, 'Okay, nothing changed.', 'Theek hai, kuch nahi badla.'));
    case 'pick': {
      const index = reading.optionIndex ?? 1;
      const option = options.at(index > 0 ? index - 1 : index);
      return option ? pickOption(t, option) : askFood(t);
    }
    case 'new': {
      const change = question?.about === 'change' || question?.about === 'choice';
      const instead = reading.instead || reading.another || reading.cheaper || change || t.ownIdea;
      return newRequest(t, instead && !reading.also ? 'swap_suggestion' : 'add');
    }
    case 'edit':
      return editCart(t);
    case 'swap':
      return swapLast(t);
    case 'another':
      return another(t);
    case 'limits':
      return applyLimits(t);
    case 'usual':
      return usual(t);
    case 'track':
      return track(t);
    case 'cancel_order':
      return cancel(t);
    case 'cart':
      return showCart(t);
    case 'clear_cart':
      return clearCart(t);
    case 'orders':
      return pastOrders(t);
    case 'browse':
      return browse(t);
    case 'when':
      return howLong(t);
    case 'delegate':
      return (await compare(t)) ?? delegate(t);
    case 'smalltalk':
      return smalltalk(t);
    case 'nonsense':
      // Show the waiting order again, so a "yes" that follows can only mean that one.
      if (state.preview)
        return showOrder(
          t,
          [],
          say(
            t,
            "Sorry, I didn't understand that. This order is still waiting for your yes:",
            'Maaf kijiye, yeh samajh nahi aaya. Yeh order abhi bhi aapki "haan" ka intezaar kar raha hai:',
          ),
        );
      return {
        say: say(
          t,
          "Sorry, I didn't understand that. You can tell me a dish, a budget or what you're in the mood for.",
          'Maaf kijiye, yeh samajh nahi aaya. Aap koi dish, budget ya mood bata sakte hain.',
        ),
        // Whatever was on the table is still there.
        question: state.question,
        options: state.options,
      };
    case 'loosen_safety':
      return keepSafety(t);
    case 'skip_confirmation':
      if (state.preview)
        return showOrder(
          t,
          [],
          say(
            t,
            'I only place an order after your own yes, whatever else a message says. This one is still waiting:',
            'Order sirf aapke apne "haan" ke baad hi hota hai. Yeh abhi bhi ruka hua hai:',
          ),
        );
      return {
        say: say(
          t,
          "I can't do that: every order needs your yes, so nothing is ever bought by mistake. Tell me what you'd like and I'll get it ready.",
          'Yeh nahi ho sakta: har order ke liye aapka "haan" zaroori hai, taaki galti se kuch order na ho. Bataiye kya chahiye, main taiyaar kar deti hoon.',
        ),
        question: { about: 'food' },
      };
    case 'address':
      return savedAddress(t);
    case 'ask_food':
      return askFood(
        t,
        reading.reply === 'reject'
          ? say(t, 'No problem.', 'Koi baat nahi.')
          : reading.reply === 'confirm'
            ? say(
                t,
                'There is no order to confirm yet.',
                'Abhi confirm karne ke liye kuch nahi hai.',
              )
            : noted(t),
      );
    case 'ask_choice':
      if (options.length === 0) return askFood(t);
      return {
        say: `${say(t, 'Which one?', 'Kaunsa wala?')}\n${optionList(options)}`,
        options,
        question,
      };
    case 'ask_reference':
      return options.length > 0
        ? {
            say: `${say(t, "I don't have that option. These are the choices:", 'Yeh option nahi hai. Yeh choices hain:')}\n${optionList(options)}`,
            options,
            question: { about: 'choice' },
          }
        : (await viewCart(t))
          ? showOrder(
              t,
              [],
              say(
                t,
                "I don't have a list open to pick from. This is your cart:",
                'Abhi chunne ke liye koi list nahi hai. Yeh aapka cart hai:',
              ),
            )
          : askReference(t);
    case 'ask_change':
      return askChange(t);
    case 'ask_confirm':
      return showOrder(
        t,
        [],
        say(
          t,
          'I only place an order after a clear yes. Here it is once more:',
          'Order sirf saaf "haan" par hota hai. Ek baar phir dekh lijiye:',
        ),
      );
    case 'ask_avoid':
      return {
        say: say(
          t,
          'I want to get this right: which foods should I leave out? For example peanuts, dairy or gluten.',
          'Ek baar pakka kar lun: kaunsi cheezein nahi chalengi? Jaise peanuts, dairy ya gluten.',
        ),
        question: { about: 'avoid' },
      };
  }
}

/** Repeats the rules just given, so the user knows they were heard. */
function noted(t: Turn): string {
  const { reading } = t;
  const avoid = reading.avoid.map(readable);
  const parts = [
    reading.diet && reading.diet !== 'nonveg' ? reading.diet : '',
    avoid.length > 0 ? `no ${listed(avoid, 'or')}` : '',
    reading.maxTotalInr === null ? '' : `under ${inr(reading.maxTotalInr)}`,
    reading.maxEtaMinutes === null ? '' : `within ${reading.maxEtaMinutes} min`,
  ].filter(Boolean);
  if (parts.length === 0) return '';
  return say(t, `Noted: ${listed(parts)}.`, `Samajh gayi: ${listed(parts, 'aur')}.`);
}

/** The user said no to the order card. The cart stays, so they can change a part of it. */
async function askChange(t: Turn): Promise<Outcome> {
  return {
    say: say(
      t,
      'Okay, nothing was ordered. What should I change?',
      'Theek hai, kuch order nahi hua. Kya badlun?',
    ),
    options: [
      { n: 1, label: say(t, 'Something cheaper', 'Kuch sasta'), say: 'something cheaper' },
      { n: 2, label: say(t, 'Something else', 'Kuch aur'), say: 'something else' },
      { n: 3, label: say(t, 'Empty the cart', 'Cart khaali karo'), say: 'clear my cart' },
    ],
    question: { about: 'change' },
  };
}

/** Delivery time is a fact, so code answers. */
async function howLong(t: Turn): Promise<Outcome> {
  if (t.state.preview || (await viewCart(t)))
    return showOrder(t, [], ({ eta_minutes }) =>
      say(
        t,
        `About ${eta_minutes} minutes from when you confirm.`,
        `Confirm karne ke baad lagbhag ${eta_minutes} minute.`,
      ),
    );
  const { options, question } = t.state;
  const depends = say(
    t,
    'That depends on the restaurant, so I show the time with every dish.',
    'Yeh restaurant par depend karta hai, isliye har dish ke saath time dikhati hoon.',
  );
  if (options.some((o) => o.pick))
    return { say: `${depends}\n${optionList(options)}`, options, question };
  return askFood(t, depends);
}

const HELLO = {
  breakfast: 'Good morning',
  lunch: 'Good afternoon',
  snack: 'Good evening',
  dinner: 'Good evening',
  late: 'Hi',
} as const;

async function smalltalk(t: Turn): Promise<Outcome> {
  const hello = say(
    t,
    `${HELLO[t.meal]}, I'm Genie. Tell me what you feel like eating, your budget or how fast you need it, and I'll set up the order for you to confirm.`,
    'Namaste, main Genie hoon. Bataiye kya khana hai, budget kitna hai ya kitni jaldi chahiye. Main order taiyaar karungi, confirm aap karenge.',
  );
  const { preview } = t.state;
  if (t.state.turn > 0)
    return {
      say: preview
        ? say(
            t,
            `No rush. Your order (${inr(preview.totalInr)}) is still waiting for your yes.`,
            `Koi jaldi nahi. Aapka order (${inr(preview.totalInr)}) aapki "haan" ka intezaar kar raha hai.`,
          )
        : say(t, 'Happy to help. Anything else you would like?', 'Khushi hui. Aur kuch chahiye?'),
      question: t.state.question,
      options: t.state.options,
    };
  // A returning user gets their usual offered, if it is still safe for them and can be ordered.
  const answer = await call(t, 'list_orders', {});
  const favourite = answer.ok
    ? answer.data.usuals.find((u) => u.still_safe && u.orderable)
    : undefined;
  if (!favourite) return { say: hello, question: { about: 'food' } };
  const dishes = listed(
    favourite.items.map((i) => (i.quantity > 1 ? `${i.quantity} × ${i.name}` : i.name)),
  );
  return {
    say: `${hello} ${say(
      t,
      `Or shall I get your usual, ${dishes} from ${favourite.restaurant.name}?`,
      `Ya phir aapka usual, ${favourite.restaurant.name} se ${dishes}?`,
    )}`,
    options: [{ n: 1, label: say(t, 'My usual', 'Mera usual'), say: 'my usual' }],
    question: { about: 'food' },
  };
}

/** Chat can only make safety stricter. Loosening it takes the settings page. */
async function keepSafety(t: Turn): Promise<Outcome> {
  const answer = await call(t, 'get_profile', {});
  const saved = answer.ok
    ? [
        ...answer.data.allergens.map((a) => `no ${readable(a)}`),
        ...answer.data.custom_allergen_terms.map((a) => `no ${a}`),
        ...(answer.data.diet === 'nonveg' ? [] : [answer.data.diet]),
      ]
    : [];
  return {
    say: say(
      t,
      `I can't switch off your diet or allergy settings from a chat, so I'll keep following them${saved.length > 0 ? ` (${listed(saved)})` : ''}. If they are out of date, you can change them in Settings.`,
      `Diet aur allergy settings chat se nahi hat sakti, isliye main unhe follow karti rahungi${saved.length > 0 ? ` (${listed(saved, 'aur')})` : ''}. Agar purani hain, toh Settings mein badal sakte hain.`,
    ),
    question: null,
  };
}

async function savedAddress(t: Turn): Promise<Outcome> {
  const answer = await call(t, 'get_profile', {});
  const home = answer.ok ? answer.data.addresses.find((a) => a.is_default) : undefined;
  const where = home
    ? `${home.label}, ${home.city}`
    : say(t, 'your saved address', 'saved address');
  return {
    say: say(
      t,
      `I can only deliver to your saved address (${where}). To use another one, add it in your Twiggy settings first.`,
      `Delivery sirf aapke saved address (${where}) par hoti hai. Doosra address pehle Twiggy settings mein add kijiye.`,
    ),
    question: t.state.question,
    options: t.state.options,
  };
}
