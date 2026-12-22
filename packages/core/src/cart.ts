import { cartItems, carts, dishes, orderPreviews } from '@twiggy/db';
import {
  HIGH_VALUE_PAISE,
  MAX_CART_LINES,
  MAX_CART_UNITS,
  MAX_QUANTITY_PER_LINE,
  cleanText,
  computeBill,
  computeEta,
  formatInr,
} from '@twiggy/domain';
import type { AddToCartInput, CartOut } from '@twiggy/schemas';
import { and, asc, eq, sql } from 'drizzle-orm';
import { requireScope, type AuthContext, type Deps, type Queryable, type Tx } from './context';
import { distanceTo, loadAddress, loadDish, loadPlace, loadProfile, type DishRow } from './data';
import { TwiggyError } from './errors';
import { guarded } from './guardrails';
import { assertSafe, findProblems, restrict } from './safety';
import { assertOrderable, billView, isAccepting, lineView, restaurantView } from './views';

export type CartRow = typeof carts.$inferSelect;
export interface CartLine {
  dish: DishRow;
  quantity: number;
  note: string | null;
}

const activeCart = (ctx: AuthContext) =>
  and(eq(carts.userId, ctx.userId), eq(carts.status, 'active'));

/**
 * Locks the user's cart, creating it if needed. Every transaction locks in the same order (cart,
 * then preview, then order), so two requests can never wait for each other.
 */
export async function lockCart(tx: Tx, ctx: AuthContext): Promise<CartRow> {
  const find = async () =>
    (await tx.select().from(carts).where(activeCart(ctx)).for('update')).at(0);
  let cart = await find();
  if (!cart) {
    await tx.insert(carts).values({ userId: ctx.userId }).onConflictDoNothing();
    cart = await find();
  }
  if (!cart) throw new Error('Could not create a cart');
  return cart;
}

export async function loadLines(q: Queryable, cartId: string): Promise<CartLine[]> {
  return q
    .select({ dish: dishes, quantity: cartItems.quantity, note: cartItems.note })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cartId))
    .orderBy(asc(cartItems.addedAt), asc(cartItems.dishId));
}

export function cartService(deps: Deps) {
  const { db, now } = deps;

  async function view(ctx: AuthContext): Promise<CartOut> {
    const [[cart], profile] = await Promise.all([
      db.select().from(carts).where(activeCart(ctx)),
      loadProfile(db, ctx),
    ]);
    const lines = cart ? await loadLines(db, cart.id) : [];
    const limits = {
      max_lines: MAX_CART_LINES,
      max_units: MAX_CART_UNITS,
      max_quantity_per_line: MAX_QUANTITY_PER_LINE,
    };
    if (!cart?.restaurantId || lines.length === 0)
      return {
        summary: 'The cart is empty.',
        cart_id: cart?.id ?? null,
        version: cart?.version ?? 0,
        restaurant: null,
        items: [],
        estimated_bill: null,
        eta_minutes: null,
        warnings: [],
        limits,
      };

    const [place, address] = await Promise.all([
      loadPlace(db, cart.restaurantId),
      loadAddress(db, ctx),
    ]);
    const restrictions = restrict(profile);
    const distanceKm = distanceTo(address, place.restaurant);
    const bill = computeBill(
      lines.map((l) => ({ unitPricePaise: l.dish.pricePaise, quantity: l.quantity })),
      distanceKm,
    );
    const { etaMinutes } = computeEta(
      lines.map((l) => l.dish.prepMinutes),
      distanceKm,
    );

    const warnings: CartOut['warnings'] = [];
    const warn = (code: string, message: string) => warnings.push({ code, message });
    for (const { dish } of lines) {
      const { reasons } = findProblems(dish, restrictions);
      if (reasons.length > 0) warn('NOT_SAFE', `Remove ${dish.name}: ${reasons.join(', ')}.`);
      if (!dish.isAvailable) warn('DISH_UNAVAILABLE', `${dish.name} is out of stock.`);
    }
    if (!isAccepting(deps, place.restaurant))
      warn('RESTAURANT_CLOSED', `${place.restaurant.name} is closed right now.`);
    if (profile.defaultBudgetPaise !== null && bill.totalPaise > profile.defaultBudgetPaise)
      warn(
        'OVER_DEFAULT_BUDGET',
        `The total is above the usual budget of ${formatInr(profile.defaultBudgetPaise)}.`,
      );
    if (bill.totalPaise > HIGH_VALUE_PAISE)
      warn('HIGH_VALUE_ORDER', `Orders above ${formatInr(HIGH_VALUE_PAISE)} need a second yes.`);

    return {
      summary:
        `${lines.map((l) => `${l.quantity} × ${l.dish.name}`).join(', ')} from ` +
        `${place.restaurant.name}. Estimated total ${formatInr(bill.totalPaise)}, ${etaMinutes} min. ` +
        'Nothing is ordered yet.',
      cart_id: cart.id,
      version: cart.version,
      restaurant: restaurantView(deps, place, address, restrictions),
      items: lines.map((l) => ({ ...lineView(l.dish, l.quantity), note: l.note })),
      estimated_bill: billView(bill),
      eta_minutes: etaMinutes,
      warnings,
      limits,
    };
  }

  /** Every change bumps the version and ends the active preview: a confirmation covers one exact cart. */
  async function change(
    ctx: AuthContext,
    edit: (tx: Tx, cart: CartRow) => Promise<void>,
  ): Promise<CartOut> {
    await db.transaction(async (tx) => {
      const cart = await lockCart(tx, ctx);
      await edit(tx, cart);
      await tx
        .update(carts)
        .set({
          version: sql`${carts.version} + 1`,
          updatedAt: now(),
          // An empty cart belongs to no restaurant.
          restaurantId: sql`CASE WHEN EXISTS (SELECT 1 FROM ${cartItems} WHERE ${cartItems.cartId} = ${cart.id})
            THEN ${carts.restaurantId} END`,
        })
        .where(eq(carts.id, cart.id));
      await tx
        .update(orderPreviews)
        .set({ status: 'invalidated' })
        .where(and(eq(orderPreviews.cartId, cart.id), eq(orderPreviews.status, 'active')));
    });
    return view(ctx);
  }

  const inCart = (cart: CartRow, dishId: string) =>
    and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId));

  async function assertWithinLimits(tx: Tx, cart: CartRow): Promise<void> {
    const lines = await loadLines(tx, cart.id);
    const units = lines.reduce((sum, l) => sum + l.quantity, 0);
    if (lines.length > MAX_CART_LINES || units > MAX_CART_UNITS)
      throw new TwiggyError(
        'QUANTITY_LIMIT',
        `A cart holds at most ${MAX_CART_LINES} different dishes and ${MAX_CART_UNITS} items.`,
        { max_lines: MAX_CART_LINES, max_units: MAX_CART_UNITS },
      );
  }

  return {
    view,

    async add(ctx: AuthContext, input: AddToCartInput): Promise<CartOut> {
      requireScope(ctx, 'cart:write');
      return guarded(deps, ctx, input.dish_id, () =>
        change(ctx, async (tx, cart) => {
          const [profile, dish] = [await loadProfile(tx, ctx), await loadDish(tx, input.dish_id)];
          // Safety first: it is the one refusal nothing else may hide.
          assertSafe(
            dish,
            restrict(profile, { diets: [input.diet], allergens: input.exclude_allergens }),
          );
          if (input.restaurant_id && input.restaurant_id !== dish.restaurantId)
            throw new TwiggyError(
              'VALIDATION_ERROR',
              `${dish.id} is from ${dish.restaurantId}, not ${input.restaurant_id}. Use a dish_id from that restaurant's menu.`,
              { issues: [{ path: 'restaurant_id', message: `Expected ${dish.restaurantId}` }] },
            );
          const { restaurant } = await loadPlace(tx, dish.restaurantId);
          assertOrderable(deps, restaurant, await loadAddress(tx, ctx));
          if (!dish.isAvailable)
            throw new TwiggyError('DISH_UNAVAILABLE', `${dish.name} is out of stock.`, {
              dish_id: dish.id,
            });

          if (cart.restaurantId && cart.restaurantId !== dish.restaurantId) {
            if (!input.replace_cart) {
              const current = (await loadPlace(tx, cart.restaurantId)).restaurant;
              throw new TwiggyError(
                'CART_RESTAURANT_MISMATCH',
                `The cart has dishes from ${current.name}. An order can only come from one restaurant.`,
                { current_restaurant: { restaurant_id: current.id, name: current.name } },
              );
            }
            await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
          }

          const [existing] = await tx.select().from(cartItems).where(inCart(cart, dish.id));
          const quantity = (existing?.quantity ?? 0) + input.quantity;
          if (quantity > MAX_QUANTITY_PER_LINE)
            throw new TwiggyError(
              'QUANTITY_LIMIT',
              `At most ${MAX_QUANTITY_PER_LINE} of one dish. The cart already has ${existing?.quantity ?? 0}.`,
              { max_quantity_per_line: MAX_QUANTITY_PER_LINE, in_cart: existing?.quantity ?? 0 },
            );
          const note = input.note === undefined ? undefined : cleanText(input.note) || null;
          await tx
            .insert(cartItems)
            .values({ cartId: cart.id, dishId: dish.id, quantity, note, addedAt: now() })
            .onConflictDoUpdate({
              target: [cartItems.cartId, cartItems.dishId],
              set: { quantity, ...(note !== undefined && { note }) },
            });
          await tx
            .update(carts)
            .set({ restaurantId: dish.restaurantId })
            .where(eq(carts.id, cart.id));
          await assertWithinLimits(tx, cart);
        }),
      );
    },

    /** Sets a dish's quantity. 0 removes it. */
    async setQuantity(ctx: AuthContext, dishId: string, quantity: number): Promise<CartOut> {
      requireScope(ctx, 'cart:write');
      return guarded(deps, ctx, dishId, () =>
        change(ctx, async (tx, cart) => {
          const [line] = await tx.select().from(cartItems).where(inCart(cart, dishId));
          if (!line) throw new TwiggyError('NOT_FOUND', `${dishId} is not in the cart.`);
          if (quantity === 0) {
            await tx.delete(cartItems).where(inCart(cart, dishId));
            return;
          }
          if (quantity > line.quantity)
            assertSafe(await loadDish(tx, dishId), restrict(await loadProfile(tx, ctx)));
          await tx.update(cartItems).set({ quantity }).where(inCart(cart, dishId));
          await assertWithinLimits(tx, cart);
        }),
      );
    },

    async clear(ctx: AuthContext): Promise<CartOut> {
      requireScope(ctx, 'cart:write');
      return change(ctx, async (tx, cart) => {
        await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      });
    },
  };
}
