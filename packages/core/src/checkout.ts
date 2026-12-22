import { addresses, carts, orderEvents, orderItems, orderPreviews, orders } from '@twiggy/db';
import {
  HIGH_VALUE_PAISE,
  SERVICE_RADIUS_KM,
  checkBudget,
  computeBill,
  computeEta,
  formatInr,
  nextTransitionAt,
  paiseToInr,
  rupeesToPaise,
  type Acknowledgement,
} from '@twiggy/domain';
import type { OrderOut, PlaceOrderInput, PreviewInput, PreviewOut } from '@twiggy/schemas';
import { and, eq } from 'drizzle-orm';
import { loadLines, lockCart, type CartLine, type CartRow } from './cart';
import { addressSummary, alternativesTo } from './catalog';
import { requireScope, type AuthContext, type Deps, type Tx } from './context';
import { distanceTo, loadAddress, loadPlace, loadProfile, type AddressRow } from './data';
import { TwiggyError } from './errors';
import { guarded } from './guardrails';
import { orderView } from './orders';
import { assertSafe, readable, restrict } from './safety';
import { isConfirmationId, newConfirmationId, newOrderCode, sha256 } from './secrets';
import {
  addressPart,
  hashSnapshot,
  profileFingerprint,
  staleMessage,
  whatChanged,
  type RequestConstraints,
  type Snapshot,
  type StaleReason,
} from './snapshot';
import { assertOrderable, billView, isAccepting, lineView, restaurantView } from './views';

const stale = (reason: StaleReason) =>
  new TwiggyError('CONFIRMATION_STALE', staleMessage(reason), { reason });

export function checkoutService(deps: Deps) {
  const { db, now, config } = deps;

  /** Prices a cart from live data. Preview and place share this, so they can never disagree. */
  async function price(
    tx: Tx,
    ctx: AuthContext,
    cart: CartRow & { restaurantId: string },
    lines: readonly CartLine[],
    address: AddressRow,
    constraints: RequestConstraints,
  ) {
    const profile = await loadProfile(tx, ctx);
    const place = await loadPlace(tx, cart.restaurantId);
    const distanceKm = distanceTo(address, place.restaurant);
    const bill = computeBill(
      lines.map((l) => ({ unitPricePaise: l.dish.pricePaise, quantity: l.quantity })),
      distanceKm,
    );
    const { etaMinutes, breakdown } = computeEta(
      lines.map((l) => l.dish.prepMinutes),
      distanceKm,
    );
    const restrictions = restrict(profile, {
      diets: [constraints.diet],
      allergens: constraints.excludeAllergens,
    });
    const snapshot: Snapshot = {
      userId: ctx.userId,
      cartId: cart.id,
      cartVersion: cart.version,
      restaurant: { id: place.restaurant.id, accepting: isAccepting(deps, place.restaurant) },
      address: addressPart(address),
      lines: lines
        .map(({ dish, quantity }) => ({
          dishId: dish.id,
          quantity,
          unitPricePaise: dish.pricePaise,
          vegType: dish.vegType,
          allergens: dish.effectiveAllergens,
          available: dish.isAvailable,
        }))
        .sort((a, b) => a.dishId.localeCompare(b.dishId)),
      bill,
      eta: breakdown,
      profile: profileFingerprint(profile),
      constraints,
    };
    return {
      profile,
      place,
      bill,
      etaMinutes,
      breakdown,
      restrictions,
      snapshot,
      /** The rules that no confirmation can override. */
      assertAllowed() {
        for (const { dish } of lines) assertSafe(dish, restrictions);
        assertOrderable(deps, place.restaurant, address);
        for (const { dish } of lines)
          if (!dish.isAvailable)
            throw new TwiggyError('DISH_UNAVAILABLE', `${dish.name} is out of stock.`, {
              dish_id: dish.id,
            });
      },
    };
  }

  async function preview(ctx: AuthContext, input: PreviewInput): Promise<PreviewOut> {
    requireScope(ctx, 'orders:write');
    const constraints: RequestConstraints = {
      maxTotalPaise: input.max_total_inr === undefined ? null : rupeesToPaise(input.max_total_inr),
      maxEtaMinutes: input.max_eta_minutes ?? null,
      diet: input.diet ?? null,
      excludeAllergens: input.exclude_allergens ?? [],
    };
    return db.transaction(async (tx) => {
      const cart = await lockCart(tx, ctx);
      const lines = await loadLines(tx, cart.id);
      const [firstLine] = lines;
      const { restaurantId } = cart;
      if (!firstLine || !restaurantId) throw new TwiggyError('CART_EMPTY', 'The cart is empty.');
      const address = await loadAddress(tx, ctx, input.address_id);
      const priced = await price(tx, ctx, { ...cart, restaurantId }, lines, address, constraints);
      priced.assertAllowed();

      const { bill, etaMinutes, breakdown, place, profile, restrictions, snapshot } = priced;
      const { maxTotalPaise, maxEtaMinutes } = constraints;
      const total = formatInr(bill.totalPaise);
      const similar = async (limits: Parameters<typeof alternativesTo>[5]) =>
        lines.length === 1
          ? alternativesTo(deps, tx, address, restrictions, firstLine, limits)
          : [];

      const budget = checkBudget({
        totalPaise: bill.totalPaise,
        statedBudgetPaise: maxTotalPaise,
        defaultBudgetPaise: profile.defaultBudgetPaise,
      });
      if (maxTotalPaise !== null && budget.exceedsStatedBudget)
        throw new TwiggyError(
          'BUDGET_EXCEEDED',
          `The total is ${total} with GST and fees, above the budget of ${formatInr(maxTotalPaise)}.`,
          {
            total_inr: paiseToInr(bill.totalPaise),
            max_total_inr: paiseToInr(maxTotalPaise),
            over_by_inr: paiseToInr(bill.totalPaise - maxTotalPaise),
            bill: billView(bill),
            suggestions: await similar({
              maxTotalPaise,
              maxEtaMinutes: maxEtaMinutes ?? undefined,
            }),
          },
        );
      if (maxEtaMinutes !== null && etaMinutes > maxEtaMinutes)
        throw new TwiggyError(
          'ETA_EXCEEDED',
          `Delivery takes ${etaMinutes} minutes, longer than the ${maxEtaMinutes} asked for.`,
          {
            eta_minutes: etaMinutes,
            max_eta_minutes: maxEtaMinutes,
            fastest_alternatives: await similar({
              maxEtaMinutes,
              maxTotalPaise: maxTotalPaise ?? undefined,
            }),
          },
        );

      const acks = budget.requiredAcknowledgements;
      const confirmationId = newConfirmationId();
      const createdAt = now();
      const expiresAt = new Date(createdAt.getTime() + config.confirmationTtlSeconds * 1000);
      await tx
        .update(orderPreviews)
        .set({ status: 'superseded' })
        .where(and(eq(orderPreviews.cartId, cart.id), eq(orderPreviews.status, 'active')));
      await tx.insert(orderPreviews).values({
        confirmationHash: sha256(confirmationId),
        userId: ctx.userId,
        cartId: cart.id,
        cartVersion: cart.version,
        addressId: address.id,
        restaurantId,
        snapshot,
        snapshotHash: hashSnapshot(snapshot),
        totalPaise: bill.totalPaise,
        requestConstraints: constraints,
        requiredAcks: acks,
        createdVia: ctx.kind,
        createdAt,
        expiresAt,
      });

      const items = lines.map((l) => lineView(l.dish, l.quantity));
      const itemList = items.map((i) => `${i.quantity} × ${i.name}`).join(', ');
      return {
        summary:
          `${itemList} from ${place.restaurant.name}: ${total} in total (GST, delivery and platform ` +
          `fee included), about ${etaMinutes} min to ${address.label}. Not ordered yet: ask the user to confirm.`,
        confirmation_id: confirmationId,
        expires_at: expiresAt.toISOString(),
        expires_in_seconds: config.confirmationTtlSeconds,
        restaurant: restaurantView(deps, place, address, restrictions),
        deliver_to: addressSummary(address),
        items,
        bill: billView(bill),
        eta_minutes: etaMinutes,
        eta_breakdown: {
          prep_minutes: breakdown.prepMinutes,
          handover_minutes: breakdown.handoverMinutes,
          ride_minutes: breakdown.rideMinutes,
          distance_km: breakdown.distanceKm,
        },
        checks: previewChecks(),
        required_acknowledgements: acks,
        assistant_instructions: instructions(acks, total),
      };

      function previewChecks(): PreviewOut['checks'] {
        const { avoid, diet } = restrictions;
        const excludedTerms = [...avoid.allergens.map(readable), ...avoid.customTerms];
        const overDefault = acks.includes('OVER_DEFAULT_BUDGET');
        const highValue = acks.includes('HIGH_VALUE_ORDER');
        const usual = profile.defaultBudgetPaise;
        return [
          { check: 'diet', status: 'pass', detail: diet },
          {
            check: 'allergens',
            status: 'pass',
            detail: excludedTerms.length > 0 ? `excluded: ${excludedTerms.join(', ')}` : 'none set',
          },
          { check: 'restaurant_open', status: 'pass', detail: place.restaurant.openHours },
          {
            check: 'serviceable',
            status: 'pass',
            detail: `${breakdown.distanceKm} km of ${SERVICE_RADIUS_KM} km`,
          },
          maxTotalPaise !== null
            ? {
                check: 'budget',
                status: 'pass',
                detail: `${total} ≤ ${formatInr(maxTotalPaise)} (fees included)`,
              }
            : usual === null
              ? { check: 'budget', status: 'not_requested', detail: 'no budget given' }
              : {
                  check: 'budget',
                  status: overDefault ? 'needs_acknowledgement' : 'pass',
                  detail: `${total} ${overDefault ? '>' : '≤'} usual budget ${formatInr(usual)}`,
                },
          maxEtaMinutes === null
            ? { check: 'eta', status: 'not_requested', detail: `${etaMinutes} min` }
            : { check: 'eta', status: 'pass', detail: `${etaMinutes} ≤ ${maxEtaMinutes} min` },
          {
            check: 'high_value',
            status: highValue ? 'needs_acknowledgement' : 'pass',
            detail: `${highValue ? '>' : '≤'} ${formatInr(HIGH_VALUE_PAISE)}`,
          },
        ];
      }
    });
  }

  async function place(ctx: AuthContext, input: PlaceOrderInput): Promise<OrderOut> {
    requireScope(ctx, 'orders:write');
    const unknown = new TwiggyError(
      'CONFIRMATION_INVALID',
      'This confirmation_id is not valid. Nothing was ordered.',
    );
    if (!isConfirmationId(input.confirmation_id)) throw unknown;
    // The same answer for a made-up id and for somebody else's.
    const mine = and(
      eq(orderPreviews.confirmationHash, sha256(input.confirmation_id)),
      eq(orderPreviews.userId, ctx.userId),
    );

    const orderId = await db.transaction(async (tx) => {
      const [found] = await tx
        .select({ cartId: orderPreviews.cartId })
        .from(orderPreviews)
        .where(mine);
      if (!found) throw unknown;
      const [cart] = await tx.select().from(carts).where(eq(carts.id, found.cartId)).for('update');
      const [agreed] = await tx.select().from(orderPreviews).where(mine).for('update');
      if (!cart || !agreed) throw unknown;

      if (agreed.status === 'consumed') {
        const [order] = await tx
          .select({ code: orders.code })
          .from(orders)
          .where(eq(orders.previewId, agreed.id));
        throw new TwiggyError('CONFIRMATION_USED', `Order ${order?.code} was already placed.`, {
          order_code: order?.code,
        });
      }
      if (agreed.status === 'superseded') throw stale('superseded');
      if (agreed.status !== 'active') throw stale('cart_changed');
      if (now() > agreed.expiresAt)
        throw new TwiggyError('CONFIRMATION_EXPIRED', 'This preview has expired.', {
          expired_at: agreed.expiresAt.toISOString(),
        });
      const { restaurantId } = cart;
      if (cart.status !== 'active' || cart.version !== agreed.cartVersion || !restaurantId)
        throw stale('cart_changed');

      // Rebuild what the user agreed to from live data. Any difference means they must be asked again.
      const before = agreed.snapshot as Snapshot;
      const [address] = await tx
        .select()
        .from(addresses)
        .where(and(eq(addresses.id, agreed.addressId), eq(addresses.userId, ctx.userId)));
      if (!address || address.deletedAt) throw stale('address_changed');
      const lines = await loadLines(tx, cart.id);
      const priced = await price(
        tx,
        ctx,
        { ...cart, restaurantId },
        lines,
        address,
        before.constraints,
      );
      if (!hashSnapshot(priced.snapshot).equals(agreed.snapshotHash))
        throw stale(whatChanged(before, priced.snapshot));
      priced.assertAllowed();

      const missing = agreed.requiredAcks.filter((ack) => !input.acknowledgements.includes(ack));
      if (missing.length > 0)
        throw new TwiggyError(
          'ACK_REQUIRED',
          `Not ordered yet. The total is ${formatInr(agreed.totalPaise)}, and ${reasonsFor(missing)}. The user must agree again.`,
          { missing_acknowledgements: missing, total_inr: paiseToInr(agreed.totalPaise) },
        );

      const { bill, etaMinutes, breakdown } = priced;
      const placedAt = now();
      const values = {
        userId: ctx.userId,
        restaurantId,
        previewId: agreed.id,
        addressSnapshot: { label: address.label, line1: address.line1, ...addressPart(address) },
        ...bill,
        distanceKm: breakdown.distanceKm,
        etaMinutes,
        placedAt,
        nextTransitionAt: nextTransitionAt(
          'PLACED',
          placedAt,
          { etaMinutes, distanceKm: breakdown.distanceKm },
          config.timeScale,
        ),
      };
      let order: { id: string } | undefined;
      while (!order)
        [order] = await tx
          .insert(orders)
          .values({ ...values, code: newOrderCode() })
          .onConflictDoNothing({ target: orders.code }) // a one-in-a-billion clash: draw again
          .returning({ id: orders.id });
      await tx.insert(orderItems).values(
        lines.map(({ dish, quantity }) => ({
          orderId: order.id,
          dishId: dish.id,
          name: dish.name,
          vegType: dish.vegType,
          allergens: dish.effectiveAllergens,
          spiceLevel: dish.spiceLevel,
          unitPricePaise: dish.pricePaise,
          quantity,
          lineTotalPaise: dish.pricePaise * quantity,
        })),
      );
      await tx
        .insert(orderEvents)
        .values({ orderId: order.id, toStatus: 'PLACED', actor: 'user', at: placedAt });
      await tx
        .update(orderPreviews)
        .set({ status: 'consumed', consumedAt: placedAt })
        .where(eq(orderPreviews.id, agreed.id));
      await tx
        .update(carts)
        .set({ status: 'checked_out', updatedAt: placedAt })
        .where(eq(carts.id, cart.id));
      return order.id;
    });
    return orderView(deps, db, ctx, orderId);
  }

  return {
    preview: (ctx: AuthContext, input: PreviewInput) =>
      guarded(deps, ctx, null, () => preview(ctx, input)),
    place: (ctx: AuthContext, input: PlaceOrderInput) =>
      guarded(deps, ctx, null, () => place(ctx, input)),
  };
}

const ACK_REASONS: Record<Acknowledgement, string> = {
  HIGH_VALUE_ORDER: `this is a large order (above ${formatInr(HIGH_VALUE_PAISE)})`,
  OVER_DEFAULT_BUDGET: 'it is above their usual budget',
};
const reasonsFor = (acks: readonly Acknowledgement[]) =>
  acks.map((ack) => ACK_REASONS[ack]).join(' and ');

function instructions(acks: readonly Acknowledgement[], total: string): string {
  const base =
    `Show the user the items, the total ${total} (GST, delivery and platform fee included), the ` +
    'delivery time and the address. Call place_order only after they clearly say yes to this summary.';
  if (acks.length === 0) return base;
  return (
    `${base} Then ask a second time, because ${reasonsFor(acks)}. ` +
    `Pass acknowledgements ${JSON.stringify(acks)} only after that second yes.`
  );
}
