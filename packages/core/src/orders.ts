import { orderEvents, orderItems, orders, restaurants } from '@twiggy/db';
import {
  dueTransitions,
  etaMinutesRemaining,
  formatInr,
  isCancellable,
  isServiceable,
  nextStatus,
  paiseToInr,
  type OrderStatus,
} from '@twiggy/domain';
import type { ListOrdersInput, OrderListOut, OrderOut, UsualOut } from '@twiggy/schemas';
import { and, asc, desc, eq, inArray, lt, lte, ne, or, type SQL } from 'drizzle-orm';
import { requireScope, type AuthContext, type Deps, type Queryable, type Tx } from './context';
import { distanceTo, loadAddress, loadPlaces, loadProfile } from './data';
import { TwiggyError } from './errors';
import { findProblems, restrict } from './safety';
import { billView, isAccepting } from './views';

type OrderRow = typeof orders.$inferSelect;

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

const notFound = () => new TwiggyError('NOT_FOUND', 'The user has no such order.');

/** Finds the caller's order by id or by code, however the code was typed. */
function ownOrder(ctx: AuthContext, ref: string): SQL | undefined {
  const mine = eq(orders.userId, ctx.userId);
  if (UUID.test(ref)) return and(mine, eq(orders.id, ref));
  const code = /^(?:TW-?)?([0-9A-Z]{6})$/.exec(ref.trim().toUpperCase())?.[1];
  if (!code) throw notFound();
  return and(mine, eq(orders.code, `TW-${code}`));
}

/**
 * Moves an order to where it should be by now. There is no background worker: this runs before
 * every read and cancel, and the row lock means two readers never record a step twice.
 */
async function settle(deps: Deps, tx: Tx, order: OrderRow): Promise<OrderRow> {
  const { transitions, status, nextTransitionAt } = dueTransitions(
    order,
    deps.now(),
    deps.config.timeScale,
  );
  if (transitions.length === 0) return order;
  const deliveredAt = transitions.find((t) => t.to === 'DELIVERED')?.at ?? null;
  const next = { status, nextTransitionAt, deliveredAt };
  await tx.update(orders).set(next).where(eq(orders.id, order.id));
  await tx.insert(orderEvents).values(
    transitions.map((t) => ({
      orderId: order.id,
      fromStatus: t.from,
      toStatus: t.to,
      actor: 'simulator' as const,
      at: t.at,
    })),
  );
  return { ...order, ...next };
}

/** Settles every order of this user that has a step due. */
export async function settleDue(deps: Deps, ctx: AuthContext): Promise<void> {
  const due = and(eq(orders.userId, ctx.userId), lte(orders.nextTransitionAt, deps.now()));
  const [any] = await deps.db.select({ id: orders.id }).from(orders).where(due).limit(1);
  if (!any) return;
  await deps.db.transaction(async (tx) => {
    const rows = await tx.select().from(orders).where(due).orderBy(asc(orders.id)).for('update');
    for (const order of rows) await settle(deps, tx, order);
  });
}

async function viewsOf(
  { now, config }: Deps,
  q: Queryable,
  rows: readonly OrderRow[],
): Promise<OrderOut[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((o) => o.id);
  const [items, events, places] = await Promise.all([
    q
      .select()
      .from(orderItems)
      .where(inArray(orderItems.orderId, ids))
      .orderBy(asc(orderItems.dishId)),
    q
      .select()
      .from(orderEvents)
      .where(inArray(orderEvents.orderId, ids))
      .orderBy(asc(orderEvents.id)),
    q
      .select({ id: restaurants.id, name: restaurants.name })
      .from(restaurants)
      .where(
        inArray(
          restaurants.id,
          rows.map((o) => o.restaurantId),
        ),
      ),
  ]);
  return rows.map((order) => {
    const name = places.find((p) => p.id === order.restaurantId)?.name ?? order.restaurantId;
    const remaining = etaMinutesRemaining(order, now(), config.timeScale);
    const address = order.addressSnapshot as { label: string; city: string };
    return {
      summary: describe(order, name, remaining),
      order_id: order.id,
      code: order.code,
      status: order.status,
      restaurant: { restaurant_id: order.restaurantId, name },
      items: items
        .filter((i) => i.orderId === order.id)
        .map((i) => ({
          dish_id: i.dishId,
          name: i.name,
          quantity: i.quantity,
          unit_price_inr: paiseToInr(i.unitPricePaise),
          line_total_inr: paiseToInr(i.lineTotalPaise),
          veg_type: i.vegType,
          allergens: i.allergens,
          spice_level: i.spiceLevel,
        })),
      bill: billView(order),
      eta_minutes: order.etaMinutes,
      eta_minutes_remaining: remaining,
      deliver_to: { label: address.label, city: address.city },
      placed_at: order.placedAt.toISOString(),
      next_status: nextStatus(order.status),
      next_status_at: order.nextTransitionAt?.toISOString() ?? null,
      cancellable: isCancellable(order.status),
      refund:
        order.status === 'CANCELLED'
          ? { amount_inr: paiseToInr(order.totalPaise), status: 'initiated' }
          : null,
      timeline: events
        .filter((e) => e.orderId === order.id)
        .map((e) => ({ status: e.toStatus, at: e.at.toISOString() })),
    };
  });
}

const STATUS_TEXT: Record<OrderStatus, string> = {
  PLACED: 'is placed and waiting for the restaurant',
  ACCEPTED: 'was accepted by the restaurant',
  PREPARING: 'is being prepared',
  OUT_FOR_DELIVERY: 'is out for delivery',
  DELIVERED: 'was delivered',
  CANCELLED: 'was cancelled',
};

function describe(order: OrderRow, restaurant: string, remaining: number): string {
  const total = formatInr(order.totalPaise);
  const tail =
    order.status === 'CANCELLED'
      ? ` A refund of ${total} was initiated.`
      : order.status === 'DELIVERED'
        ? ''
        : ` About ${remaining} min to go.${isCancellable(order.status) ? ' It can still be cancelled.' : ''}`;
  return `Order ${order.code} from ${restaurant} (${total}) ${STATUS_TEXT[order.status]}.${tail}`;
}

/** One order, as stored. Callers settle it first. */
export async function orderView(
  deps: Deps,
  q: Queryable,
  ctx: AuthContext,
  id: string,
): Promise<OrderOut> {
  const rows = await q.select().from(orders).where(ownOrder(ctx, id));
  const [view] = await viewsOf(deps, q, rows);
  if (!view) throw notFound();
  return view;
}

const encodeCursor = (o: OrderRow) =>
  Buffer.from(`${o.placedAt.toISOString()} ${o.id}`).toString('base64url');

function decodeCursor(cursor: string): { placedAt: Date; id: string } {
  const [time = '', id = ''] = Buffer.from(cursor, 'base64url').toString().split(' ');
  const placedAt = new Date(time);
  if (Number.isNaN(placedAt.getTime()) || !UUID.test(id))
    throw new TwiggyError('VALIDATION_ERROR', 'This cursor is not valid.', {
      issues: [{ path: 'cursor', message: 'Use next_cursor from the previous page' }],
    });
  return { placedAt, id };
}

export function orderService(deps: Deps) {
  const { db, now } = deps;

  return {
    /** One order, up to date. Without a reference, the most recent one. */
    async get(ctx: AuthContext, ref?: string): Promise<OrderOut> {
      await settleDue(deps, ctx);
      if (ref !== undefined) return orderView(deps, db, ctx, ref);
      const [latest] = await db
        .select()
        .from(orders)
        .where(eq(orders.userId, ctx.userId))
        .orderBy(desc(orders.placedAt), desc(orders.id))
        .limit(1);
      if (!latest) throw new TwiggyError('NOT_FOUND', 'The user has not ordered anything yet.');
      return orderView(deps, db, ctx, latest.id);
    },

    async list(ctx: AuthContext, input: ListOrdersInput): Promise<OrderListOut> {
      await settleDue(deps, ctx);
      const after = input.cursor === undefined ? undefined : decodeCursor(input.cursor);
      const rows = await db
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.userId, ctx.userId),
            input.status && eq(orders.status, input.status),
            after &&
              or(
                lt(orders.placedAt, after.placedAt),
                and(eq(orders.placedAt, after.placedAt), lt(orders.id, after.id)),
              ),
          ),
        )
        .orderBy(desc(orders.placedAt), desc(orders.id))
        .limit(input.limit + 1);
      const page = rows.slice(0, input.limit);
      const last = page.at(-1);
      return {
        orders: await viewsOf(deps, db, page),
        next_cursor: last && rows.length > page.length ? encodeCursor(last) : null,
      };
    },

    async cancel(ctx: AuthContext, ref: string, reason?: string): Promise<OrderOut> {
      requireScope(ctx, 'orders:write');
      await settleDue(deps, ctx);
      const id = await db.transaction(async (tx) => {
        const [found] = await tx.select().from(orders).where(ownOrder(ctx, ref)).for('update');
        if (!found) throw notFound();
        // An order that should already be cooking can't be cancelled, even if nobody looked.
        const order = await settle(deps, tx, found);
        if (!isCancellable(order.status))
          throw new TwiggyError(
            'ORDER_NOT_CANCELLABLE',
            `Order ${order.code} ${STATUS_TEXT[order.status]}, so it can no longer be cancelled.`,
            { status: order.status, order_code: order.code },
          );
        const at = now();
        await tx
          .update(orders)
          .set({
            status: 'CANCELLED',
            cancelledAt: at,
            nextTransitionAt: null,
            cancelReason: reason ?? null,
          })
          .where(eq(orders.id, order.id));
        await tx.insert(orderEvents).values({
          orderId: order.id,
          fromStatus: order.status,
          toStatus: 'CANCELLED',
          actor: 'user',
          note: reason,
          at,
        });
        return order.id;
      });
      return orderView(deps, db, ctx, id);
    },

    /** The orders this user repeats most, and whether they could be placed again right now. */
    async usuals(ctx: AuthContext): Promise<UsualOut[]> {
      const recent = await db
        .select()
        .from(orders)
        .where(and(eq(orders.userId, ctx.userId), ne(orders.status, 'CANCELLED')))
        .orderBy(desc(orders.placedAt))
        .limit(50);
      const byContent = Map.groupBy(await viewsOf(deps, db, recent), (o) =>
        o.items.map((i) => `${i.dish_id}x${i.quantity}`).join(),
      );
      const top = [...byContent.values()].sort((a, b) => b.length - a.length).slice(0, 3);
      if (top.length === 0) return [];

      const [profile, address] = [await loadProfile(db, ctx), await loadAddress(db, ctx)];
      const places = await loadPlaces(
        db,
        inArray(
          restaurants.id,
          top.flatMap((group) => group.map((o) => o.restaurant.restaurant_id)),
        ),
      );
      return top.flatMap((group) => {
        const [last] = group;
        const place = places.find((p) => p.restaurant.id === last?.restaurant.restaurant_id);
        if (!last || !place) return [];
        const dishes = last.items.map((i) => place.menu.find((d) => d.id === i.dish_id));
        const { restaurant } = place;
        return {
          restaurant: last.restaurant,
          items: last.items.map(({ dish_id, name, quantity }) => ({ dish_id, name, quantity })),
          times_ordered: group.length,
          last_ordered_at: last.placed_at,
          still_safe: dishes.every(
            (d) => d && findProblems(d, restrict(profile)).reasons.length === 0,
          ),
          orderable:
            isAccepting(deps, restaurant) &&
            isServiceable(address, restaurant, distanceTo(address, restaurant)) &&
            dishes.every((d) => d?.isAvailable),
        };
      });
    },
  };
}
