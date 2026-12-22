import { carts, guardrailEvents, orderEvents, orders } from '@twiggy/db';
import type { LiveEvent } from '@twiggy/schemas';
import { and, asc, eq, gt, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { cartService } from './cart';
import type { AuthContext, Deps } from './context';
import { eventView } from './guardrails';
import { orderView, settleDue } from './orders';

/** How far a listener has got. */
export interface Position {
  /** The cart's id and version, or null before the first look. */
  cart: string | null;
  orderEvent: number;
  guardrailEvent: number;
}
/** What a listener that connects again has already been told. */
export type Seen = Pick<Position, 'orderEvent' | 'guardrailEvent'>;

/**
 * What changed for one user, from any client: this browser, another tab or an AI assistant. It is
 * read from the database each time, because the request that made a change may have run on
 * another server.
 */
export function changeService(deps: Deps, cart: ReturnType<typeof cartService>) {
  const { db } = deps;

  async function marks(ctx: AuthContext) {
    const [[active], [order], [guardrail]] = await Promise.all([
      db
        .select({ id: carts.id, version: carts.version })
        .from(carts)
        .where(and(eq(carts.userId, ctx.userId), eq(carts.status, 'active'))),
      db
        .select({ last: sql<number>`coalesce(max(${orderEvents.id}), 0)::int` })
        .from(orderEvents)
        .innerJoin(orders, eq(orders.id, orderEvents.orderId))
        .where(eq(orders.userId, ctx.userId)),
      db
        .select({ last: sql<number>`coalesce(max(${guardrailEvents.id}), 0)::int` })
        .from(guardrailEvents)
        .where(eq(guardrailEvents.userId, ctx.userId)),
    ]);
    return {
      cart: active ? `${active.id}:${active.version}` : 'none',
      orderEvent: order?.last ?? 0,
      guardrailEvent: guardrail?.last ?? 0,
    };
  }

  return {
    /**
     * A first look sends the cart and every order on its way, so a listener starts up to date.
     * With `after`, orders that moved on and refusals since then are sent too.
     */
    async since(
      ctx: AuthContext,
      position: Position | null,
      after: Seen | null = null,
    ): Promise<{ events: LiveEvent[]; position: Position }> {
      await settleDue(deps, ctx);
      const next = await marks(ctx);
      const events: LiveEvent[] = [];
      if (next.cart !== position?.cart)
        events.push({ event: 'cart.updated', data: await cart.view(ctx) });

      const seen = (position ?? after ?? next).orderEvent;
      if (!position || next.orderEvent > seen) {
        const moved = db
          .select({ id: orderEvents.orderId })
          .from(orderEvents)
          .where(gt(orderEvents.id, seen));
        const rows = await db
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.userId, ctx.userId),
              or(
                inArray(orders.id, moved),
                position ? undefined : isNotNull(orders.nextTransitionAt),
              ),
            ),
          )
          .orderBy(asc(orders.placedAt));
        for (const { id } of rows)
          events.push({
            event: 'order.updated',
            data: await orderView(deps, db, ctx, id),
          });
      }

      // Someone who opens the page afresh isn't shown old refusals.
      const told = (position ?? after ?? next).guardrailEvent;
      if (next.guardrailEvent > told) {
        const rows = await db
          .select()
          .from(guardrailEvents)
          .where(and(eq(guardrailEvents.userId, ctx.userId), gt(guardrailEvents.id, told)))
          .orderBy(asc(guardrailEvents.id));
        for (const row of rows) events.push({ event: 'guardrail.triggered', data: eventView(row) });
      }
      return { events, position: next };
    },
  };
}
