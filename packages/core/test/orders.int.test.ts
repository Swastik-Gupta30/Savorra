import { orderEvents } from '@twiggy/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, inBrowser, refusal, type World } from './world';

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world?.drop());

const listAll = { limit: 10 };

describe('order tracking', () => {
  it('moves on its own, and shows the truth to someone who looks late', async () => {
    const ctx = await world.newUser();
    const { code, placed_at } = await world.order(ctx);
    world.wait(40);
    expect((await world.orders.get(ctx, code)).status).toBe('ACCEPTED');
    world.wait(3600);
    const order = await world.orders.get(ctx, code);
    expect(order).toMatchObject({
      status: 'DELIVERED',
      eta_minutes_remaining: 0,
      next_status: null,
      next_status_at: null,
      cancellable: false,
    });
    const seconds = order.timeline.map((t) => (Date.parse(t.at) - Date.parse(placed_at)) / 1000);
    expect(order.timeline.map((t) => t.status)).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
    expect(seconds).toEqual([0, 30, 75, 105, 156]);
  });

  it('records each step once when many readers arrive together', async () => {
    const ctx = await world.newUser();
    const { code } = await world.order(ctx);
    world.wait(3600);
    const before = await world.db.$count(orderEvents);
    await Promise.all(Array.from({ length: 10 }, () => world.orders.get(ctx, code)));
    expect((await world.db.$count(orderEvents)) - before).toBe(4);
  });

  it('finds orders by id, by code in any form, or the latest', async () => {
    const ctx = await world.newUser();
    await world.order(ctx);
    world.wait(1);
    const { code, order_id } = await world.order(ctx);
    for (const ref of [order_id, code, code.toLowerCase(), code.slice(3), undefined])
      expect((await world.orders.get(ctx, ref)).code).toBe(code);
    for (const ref of ['TW-000000', 'nonsense', '\u0000'])
      expect((await refusal(world.orders.get(ctx, ref))).code).toBe('NOT_FOUND');
  });

  it('pages through history and filters by status', async () => {
    const ctx = await world.newUser();
    const codes = [];
    for (let i = 0; i < 3; i += 1) codes.unshift((await world.order(ctx)).code);
    const first = await world.orders.list(ctx, { limit: 2 });
    const second = await world.orders.list(ctx, { limit: 2, cursor: first.next_cursor! });
    const seen = [...first.orders, ...second.orders].map((o) => o.code);
    expect(seen.sort()).toEqual(codes.sort());
    expect(second.next_cursor).toBeNull();

    await world.orders.cancel(ctx, codes[0]!);
    const cancelled = await world.orders.list(ctx, { limit: 5, status: 'CANCELLED' });
    expect(cancelled.orders.map((o) => o.code)).toEqual([codes[0]]);
    expect((await refusal(world.orders.list(ctx, { limit: 2, cursor: 'x' }))).code).toBe(
      'VALIDATION_ERROR',
    );
  });
});

describe('cancelling', () => {
  it('works for at least 75 seconds and starts a refund', async () => {
    const ctx = await world.newUser();
    const { code } = await world.order(ctx);
    world.wait(74);
    expect(await world.orders.cancel(ctx, code, 'changed my mind')).toMatchObject({
      status: 'CANCELLED',
      refund: { amount_inr: 120.6, status: 'initiated' },
      next_status_at: null,
      timeline: [{ status: 'PLACED' }, { status: 'ACCEPTED' }, { status: 'CANCELLED' }],
    });
    world.wait(3600);
    expect((await world.orders.get(ctx, code)).status).toBe('CANCELLED');
  });

  it('is refused once cooking should have started, even if nobody looked', async () => {
    const ctx = await world.newUser();
    const { code } = await world.order(ctx);
    world.wait(75);
    expect(await refusal(world.orders.cancel(ctx, code))).toMatchObject({
      code: 'ORDER_NOT_CANCELLABLE',
      details: { status: 'PREPARING' },
    });
    expect((await world.orders.get(ctx, code)).status).toBe('PREPARING');
  });

  it('cancels once when requests race', async () => {
    const ctx = await world.newUser();
    const { code } = await world.order(ctx);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => world.orders.cancel(ctx, code)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
});

it('finds the usual order and says whether it is still safe', async () => {
  const ctx = await world.newUser();
  expect(await world.orders.usuals(ctx)).toEqual([]);
  await world.order(ctx, 'D2708');
  await world.order(ctx);
  await world.order(ctx);
  const [usual, other] = await world.orders.usuals(ctx);
  expect(usual).toMatchObject({
    restaurant: { restaurant_id: 'R109' },
    items: [{ dish_id: 'D2707', quantity: 1 }],
    times_ordered: 2,
    still_safe: true,
    orderable: true,
  });
  expect(other?.times_ordered).toBe(1);
  await world.accounts.updateProfile(inBrowser(ctx), { allergens: ['gluten'] });
  expect((await world.orders.usuals(ctx))[0]?.still_safe).toBe(false);
});

it("never shows one user another user's orders", async () => {
  const [ctx, stranger] = [await world.newUser(), await world.newUser()];
  const { code, order_id } = await world.order(ctx);
  for (const ref of [code, order_id]) {
    expect((await refusal(world.orders.get(stranger, ref))).code).toBe('NOT_FOUND');
    expect((await refusal(world.orders.cancel(stranger, ref))).code).toBe('NOT_FOUND');
  }
  expect((await world.orders.list(stranger, listAll)).orders).toEqual([]);
  expect((await world.orders.get(ctx, code)).status).toBe('PLACED');
});
