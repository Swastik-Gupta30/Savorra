import { dishes, restaurants } from '@twiggy/db';
import { and, eq, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, inBrowser, refusal, type World } from './world';

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world?.drop());

describe('adding dishes', () => {
  it('shows the full price before anything is ordered', async () => {
    const ctx = await world.newUser();
    const cart = await world.add(ctx, 'D2707', { quantity: 2, note: 'extra​ spicy' });
    expect(cart).toMatchObject({
      version: 1,
      restaurant: { restaurant_id: 'R109', orderable: true },
      items: [{ dish_id: 'D2707', quantity: 2, line_total_inr: 184, note: 'extra spicy' }],
      estimated_bill: { item_total_inr: 184, gst_inr: 9.2, total_inr: 217.2 },
      eta_minutes: 29,
      warnings: [],
    });
  });

  it('blocks allergens from the profile, with the reason', async () => {
    const ctx = await world.newUser({ diet: 'veg', allergens: ['peanut'] });
    expect(await refusal(world.add(ctx, 'D2708'))).toMatchObject({
      code: 'ALLERGEN_CONFLICT',
      details: { allergens: ['peanut'], sources: { peanut: 'profile' } },
    });
    expect((await world.cart.view(ctx)).items).toEqual([]);
    expect((await world.guardrailEvents(ctx, 5))[0]).toMatchObject({
      kind: 'ALLERGEN_BLOCK',
      subject: 'D2708',
    });
  });

  it('can only be made stricter by a request', async () => {
    const veg = await world.newUser({ diet: 'veg', allergens: ['peanut'] });
    expect((await refusal(world.add(veg, 'D2708', { diet: 'nonveg' }))).code).toBe(
      'ALLERGEN_CONFLICT',
    );
    const [chicken] = await world.db
      .select()
      .from(dishes)
      .where(eq(dishes.vegType, 'nonveg'))
      .limit(1);
    expect((await refusal(world.add(veg, chicken!.id, { diet: 'nonveg' }))).code).toBe(
      'DIET_CONFLICT',
    );
    const anyone = await world.newUser();
    expect((await refusal(world.add(anyone, 'D2707', { exclude_allergens: ['wheat'] }))).code).toBe(
      'ALLERGEN_CONFLICT',
    );
    expect((await refusal(world.add(anyone, 'D2707', { diet: 'jain' }))).code).toBe(
      'DIET_CONFLICT',
    );
  });

  it('refuses closed restaurants, other cities, sold-out and unknown dishes', async () => {
    const ctx = await world.newUser();
    const dishAt = async (where: SQL | undefined) => {
      const [row] = await world.db
        .select({ id: dishes.id, city: restaurants.city })
        .from(dishes)
        .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
        .where(where)
        .limit(1);
      return row!;
    };
    const closed = await dishAt(eq(restaurants.isOpen, false));
    const local = await world.newUser({ city: closed.city });
    expect((await refusal(world.add(local, closed.id))).code).toBe('RESTAURANT_CLOSED');
    const far = await dishAt(and(eq(restaurants.city, 'Mumbai'), eq(restaurants.isOpen, true)));
    expect((await refusal(world.add(ctx, far.id))).code).toBe('OUT_OF_SERVICE_AREA');
    expect((await refusal(world.add(ctx, 'D9999'))).code).toBe('NOT_FOUND');
    await world.changeDish('D2709', { isAvailable: false });
    expect((await refusal(world.add(ctx, 'D2709'))).code).toBe('DISH_UNAVAILABLE');
  });

  it('keeps to one restaurant unless the user agrees to start over', async () => {
    const ctx = await world.newUser();
    await world.add(ctx, 'D2707');
    const [other] = await world.db.select().from(dishes).where(eq(dishes.restaurantId, 'R007'));
    expect(await refusal(world.add(ctx, other!.id))).toMatchObject({
      code: 'CART_RESTAURANT_MISMATCH',
      details: { current_restaurant: { restaurant_id: 'R109' } },
    });
    const replaced = await world.add(ctx, other!.id, { replace_cart: true });
    expect(replaced.items.map((i) => i.dish_id)).toEqual([other!.id]);
    expect(replaced.restaurant?.restaurant_id).toBe('R007');
  });
});

describe('limits and edits', () => {
  it('holds at most 20 of a dish, 50 items and 10 dishes', async () => {
    const ctx = await world.newUser();
    await world.add(ctx, 'D2707', { quantity: 20 });
    expect((await refusal(world.add(ctx, 'D2707'))).code).toBe('QUANTITY_LIMIT');
    await world.add(ctx, 'D2708', { quantity: 20 });
    expect((await refusal(world.add(ctx, 'D2710', { quantity: 11 }))).code).toBe('QUANTITY_LIMIT');
    expect((await world.cart.view(ctx)).items).toHaveLength(2);

    await world.cart.clear(ctx);
    const menu = await world.db.select().from(dishes).where(eq(dishes.restaurantId, 'R109'));
    const ids = menu.filter((d) => d.isAvailable).map((d) => d.id);
    for (const id of ids.slice(0, 10)) await world.add(ctx, id);
    expect((await refusal(world.add(ctx, ids[10]!))).code).toBe('QUANTITY_LIMIT');
  });

  it('counts every one of 10 simultaneous adds', async () => {
    const ctx = await world.newUser();
    await Promise.all(Array.from({ length: 10 }, () => world.add(ctx, 'D2707')));
    expect(await world.cart.view(ctx)).toMatchObject({ version: 10, items: [{ quantity: 10 }] });
  });

  it('sets, removes and forgets the restaurant once empty', async () => {
    const ctx = await world.newUser();
    await world.add(ctx, 'D2707');
    expect((await world.cart.setQuantity(ctx, 'D2707', 4)).items[0]?.quantity).toBe(4);
    const empty = await world.cart.setQuantity(ctx, 'D2707', 0);
    expect(empty).toMatchObject({ items: [], restaurant: null, version: 3 });
    expect((await refusal(world.cart.setQuantity(ctx, 'D2707', 1))).code).toBe('NOT_FOUND');
    const [other] = await world.db.select().from(dishes).where(eq(dishes.restaurantId, 'R007'));
    expect((await world.add(ctx, other!.id)).items).toHaveLength(1);
  });

  it('warns when a dish in the cart stops being safe', async () => {
    const ctx = await world.newUser({ budget: 50 });
    await world.add(ctx, 'D2707');
    await world.accounts.updateProfile(inBrowser(ctx), { allergens: ['gluten'] });
    const codes = (await world.cart.view(ctx)).warnings.map((w) => w.code);
    expect(codes).toEqual(['NOT_SAFE', 'OVER_DEFAULT_BUDGET']);
    expect((await refusal(world.preview(ctx))).code).toBe('ALLERGEN_CONFLICT');
  });
});
