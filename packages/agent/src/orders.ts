import type { ChatMessage, OrderOut } from '@twiggy/schemas';
import { askFood, showOrder } from './basket';
import { afterOrder } from './reading';
import {
  both,
  call,
  card,
  changeCart,
  numbered,
  previewCart,
  refused,
  say,
  viewCart,
  type Outcome,
  type Turn,
} from './turn';
import { inr, times } from './words';

export type CardAction = Extract<ChatMessage, { action: unknown }>['action'];

/**
 * The only code that can place an order (docs/AGENT_DESIGN.md §6.2). No language model runs here or
 * can get here: it takes a plain yes, or the Confirm button, for the exact order that was shown.
 */
export async function place(t: Turn, action: CardAction | null): Promise<Outcome> {
  const { state } = t;
  const { preview } = state;
  if (action && action.confirmation_id !== preview?.confirmationId) return outdatedCard(t);
  if (!preview) return askFood(t);

  const highValue = preview.acknowledgements.includes('HIGH_VALUE_ORDER');
  // A double tap on the first Confirm button must not count as the second yes.
  const secondYes = preview.askedTwice && action?.type !== 'confirm';
  if (highValue && !secondYes) return askAgain(t);

  const placed = await call(t, 'place_order', {
    confirmation_id: preview.confirmationId,
    acknowledgements: preview.acknowledgements,
  });
  state.preview = null;
  if (placed.ok) {
    const order = placed.data;
    Object.assign(state, {
      ledger: afterOrder(state.ledger),
      proposal: [],
      seen: [],
      lastDishId: null,
      orderCode: order.code,
    });
    return {
      say: say(
        t,
        `Order placed! **${order.code}** from ${order.restaurant.name}: ${itemsOf(t, order)}, ${inr(order.bill.total_inr)}, arriving in about ${order.eta_minutes} min.${cancelHint(t, order)}`,
        `Order ho gaya! **${order.code}**, ${order.restaurant.name} se: ${itemsOf(t, order)}, ${inr(order.bill.total_inr)}, lagbhag ${order.eta_minutes} min mein.${cancelHint(t, order)}`,
      ),
      order,
      question: null,
    };
  }
  if (placed.code === 'CONFIRMATION_USED')
    return {
      decision: 'answer',
      reason: 'This order was already placed',
      say: say(
        t,
        `That order is already placed: ${String(placed.details.order_code)}. I haven't ordered it twice.`,
        `Yeh order pehle hi ho chuka hai: ${String(placed.details.order_code)}. Dobara order nahi kiya.`,
      ),
      question: null,
    };
  // Expired, or something changed since the card was shown. An old yes never counts for a new order.
  const before = preview.totalInr;
  const outcome = await showOrder(t, [], ({ bill }) =>
    placed.code === 'CONFIRMATION_EXPIRED'
      ? say(
          t,
          'That took a while, so I checked the order again. Nothing was ordered yet.',
          'Thoda time ho gaya, isliye maine order dobara check kiya. Abhi kuch order nahi hua.',
        )
      : bill.total_inr !== before
        ? say(
            t,
            `Hold on: the total changed from ${inr(before)} to ${inr(bill.total_inr)}. Nothing was ordered yet.`,
            `Rukiye: total ${inr(before)} se ${inr(bill.total_inr)} ho gaya hai. Abhi kuch order nahi hua.`,
          )
        : say(
            t,
            'Something about this order changed, so please check it again. Nothing was ordered yet.',
            'Order mein kuch badla hai, ek baar phir dekh lijiye. Abhi kuch order nahi hua.',
          ),
  );
  return {
    decision: 'clarify',
    reason: 'The order changed or expired, so it needs a new yes',
    ...outcome,
  };
}

/** Orders above ₹2,000 need a second yes, with the amount repeated. */
async function askAgain(t: Turn): Promise<Outcome> {
  const answer = await previewCart(t);
  if (!answer.ok || !answer.data.required_acknowledgements.includes('HIGH_VALUE_ORDER'))
    return showOrder(t);
  const { preview } = t.state;
  if (preview) preview.askedTwice = true;
  const total = inr(answer.data.bill.total_inr);
  return {
    decision: 'ask_again',
    reason: 'Orders above ₹2,000 need a second yes',
    say: say(
      t,
      `Just to double-check: this order is **${total}**, which is above ₹2,000. Should I really place it?`,
      `Ek baar phir pooch rahi hoon: yeh order **${total}** ka hai, ₹2,000 se zyada. Pakka order kar dun?`,
    ),
    preview: card(answer.data, true),
    question: null,
  };
}

/** The button belongs to a card that is no longer the current order. */
async function outdatedCard(t: Turn): Promise<Outcome> {
  const { state } = t;
  if (!(await viewCart(t)))
    return {
      decision: 'answer',
      reason: 'That card is out of date',
      say: state.orderCode
        ? say(
            t,
            `That order is already placed: ${state.orderCode}.`,
            `Yeh order pehle hi ho chuka hai: ${state.orderCode}.`,
          )
        : say(t, 'That order is no longer in your cart.', 'Yeh order ab cart mein nahi hai.'),
      // Whatever Genie last offered is still on the table.
      options: state.options,
      question: state.question,
    };
  const outcome = await showOrder(
    t,
    [],
    say(
      t,
      'That card was out of date. This is your order now:',
      'Woh card purana tha. Aapka order ab yeh hai:',
    ),
  );
  return { decision: 'clarify', reason: 'That card is out of date', ...outcome };
}

const itemsOf = (t: Turn, order: OrderOut) =>
  both(
    t,
    order.items.map((i) => times(i.quantity, i.name)),
  );

const cancelHint = (t: Turn, order: OrderOut): string =>
  order.cancellable
    ? ` ${say(t, 'You can cancel until the kitchen starts.', 'Kitchen shuru hone tak cancel kar sakte hain.')}`
    : '';

// ---------- Orders already placed ----------

const STATUS: Record<OrderOut['status'], readonly [en: string, hi: string]> = {
  PLACED: ['is placed and waiting for the restaurant', 'place ho gaya hai, restaurant ka wait hai'],
  ACCEPTED: ['was accepted by the restaurant', 'restaurant ne accept kar liya hai'],
  PREPARING: ['is being prepared', 'ban raha hai'],
  OUT_FOR_DELIVERY: ['is out for delivery', 'delivery ke liye nikal chuka hai'],
  DELIVERED: ['was delivered', 'deliver ho chuka hai'],
  CANCELLED: ['was cancelled', 'cancel ho chuka hai'],
};

function describeOrder(t: Turn, order: OrderOut): string {
  const open = order.status !== 'DELIVERED' && order.status !== 'CANCELLED';
  const left = open
    ? say(
        t,
        ` About ${order.eta_minutes_remaining} min to go.`,
        ` Lagbhag ${order.eta_minutes_remaining} min aur.`,
      )
    : '';
  const [en, hi] = STATUS[order.status];
  return `**${order.code}** (${itemsOf(t, order)}, ${order.restaurant.name}) ${say(t, en, hi)}.${left}`;
}

export async function track(t: Turn): Promise<Outcome> {
  const { orderCode } = t.reading;
  const answer = await call(t, 'track_order', orderCode ? { order_id: orderCode } : {});
  if (!answer.ok)
    return {
      ...refused(answer),
      decision: 'answer',
      reason: 'There is no order to track',
      say: orderCode
        ? say(t, `I can't find an order ${orderCode}.`, `${orderCode} naam ka order nahi mila.`)
        : say(t, "You haven't ordered anything yet.", 'Aapne abhi tak kuch order nahi kiya.'),
    };
  t.state.orderCode = answer.data.code; // "cancel it" now means this one
  return { say: describeOrder(t, answer.data) + cancelHint(t, answer.data), order: answer.data };
}

export async function cancel(t: Turn): Promise<Outcome> {
  const answer = await call(t, 'list_orders', {});
  if (!answer.ok) return refused(answer);
  const { orders } = answer.data;
  const { orderCode } = t.reading;
  const named = orderCode ? orders.filter((o) => o.code === orderCode) : orders;
  const possible = named.filter((o) => o.cancellable);
  const [latest] = named;
  const [only] = possible;
  if (possible.length > 1)
    return {
      decision: 'clarify',
      reason: 'You have several orders that can still be cancelled',
      say: say(t, 'Which order should I cancel?', 'Kaunsa order cancel karun?'),
      options: numbered(
        possible.map((o) => ({
          label: `${o.code}, ${o.restaurant.name}, ${inr(o.bill.total_inr)}`,
          say: `cancel my order ${o.code}`,
        })),
      ),
      question: { about: 'choice' },
    };
  if (!only)
    return {
      reason: 'There is no order that can still be cancelled',
      say: latest
        ? say(
            t,
            `${describeOrder(t, latest)} It can't be cancelled any more.`,
            `${describeOrder(t, latest)} Ab cancel nahi ho sakta.`,
          )
        : say(t, 'You have no order to cancel.', 'Cancel karne ke liye koi order nahi hai.'),
      ...(latest && { order: latest }),
    };
  const cancelled = await call(t, 'cancel_order', { order_id: only.code });
  if (!cancelled.ok) return refused(cancelled);
  const { code, refund } = cancelled.data;
  return {
    say: say(
      t,
      `**${code}** is cancelled. A refund of ${inr(refund?.amount_inr ?? 0)} is on its way.`,
      `**${code}** cancel ho gaya. ${inr(refund?.amount_inr ?? 0)} ka refund shuru ho gaya hai.`,
    ),
    order: cancelled.data,
  };
}

export async function pastOrders(t: Turn): Promise<Outcome> {
  const answer = await call(t, 'list_orders', {});
  if (!answer.ok) return refused(answer);
  const { orders } = answer.data;
  if (orders.length === 0)
    return {
      say: say(t, "You haven't ordered anything yet.", 'Aapne abhi tak kuch order nahi kiya.'),
    };
  return {
    say: `${say(t, 'Your latest orders:', 'Aapke pichhle orders:')}\n${orders.map((o) => `- ${describeOrder(t, o)}`).join('\n')}`,
  };
}

// ---------- The cart itself ----------

export async function showCart(t: Turn): Promise<Outcome> {
  return (await viewCart(t))
    ? showOrder(t, [], say(t, 'This is your cart:', 'Yeh aapka cart hai:'))
    : askFood(t, say(t, 'Your cart is empty.', 'Aapka cart khaali hai.'));
}

export async function clearCart(t: Turn): Promise<Outcome> {
  const refusal = await changeCart(t, 'clear_cart', {});
  if (refusal) return refused(refusal);
  const { state } = t;
  Object.assign(state, {
    ledger: afterOrder(state.ledger),
    proposal: [],
    seen: [],
    lastDishId: null,
  });
  return askFood(t, say(t, 'Your cart is empty now.', 'Cart khaali kar diya.'));
}
