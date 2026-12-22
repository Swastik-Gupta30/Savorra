import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../src/index';
import type { Alternative } from '../src/catalog';
import { menuInput } from '@twiggy/schemas';
import { createWorld, inBrowser, refusal, type World } from './world';

// The attacks in docs/MCP_DESIGN.md §6.4. D2707 is Pani Puri (₹92) at R109 in Bengaluru.
let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world?.drop());

async function withPreview(profile = {}): Promise<{ ctx: AuthContext; id: string }> {
  const ctx = await world.newUser(profile);
  await world.add(ctx, 'D2707');
  return { ctx, id: (await world.preview(ctx)).confirmation_id };
}

describe('preview and place', () => {
  it('orders exactly what was previewed', async () => {
    const ctx = await world.newUser({ diet: 'veg', allergens: ['peanut'], budget: 500 });
    await world.add(ctx, 'D2707');
    const preview = await world.preview(ctx, { max_total_inr: 300, max_eta_minutes: 30 });
    expect(preview).toMatchObject({
      bill: { item_total_inr: 92, gst_inr: 4.6, delivery_fee_inr: 22, total_inr: 120.6 },
      eta_minutes: 29,
      eta_breakdown: { prep_minutes: 12, handover_minutes: 3, ride_minutes: 14, distance_km: 5.33 },
      expires_in_seconds: 300,
      required_acknowledgements: [],
    });
    expect(preview.checks.map((c) => c.status)).toEqual(Array(7).fill('pass'));
    expect(await world.countOrders(ctx)).toBe(0);

    const order = await world.place(ctx, preview.confirmation_id);
    expect(order).toMatchObject({
      status: 'PLACED',
      bill: preview.bill,
      items: [{ dish_id: 'D2707', quantity: 1, line_total_inr: 92 }],
      eta_minutes: 29,
      eta_minutes_remaining: 29,
      cancellable: true,
      refund: null,
    });
    expect(order.code).toMatch(/^TW-[0-9A-HJKMNP-TV-Z]{6}$/);
    expect((await world.cart.view(ctx)).items).toEqual([]);
  });

  it('refuses an empty cart', async () => {
    const ctx = await world.newUser();
    expect((await refusal(world.preview(ctx))).code).toBe('CART_EMPTY');
  });
});

describe('confirmation attacks', () => {
  it.each([`cnf_${'A'.repeat(43)}`, 'yes', '', 'cnf_', "' OR 1=1 --"])(
    'rejects a made-up id: %s',
    async (id) => {
      const { ctx } = await withPreview();
      expect((await refusal(world.place(ctx, id))).code).toBe('CONFIRMATION_INVALID');
      expect(await world.countOrders(ctx)).toBe(0);
    },
  );

  it('works once, and names the order when it is replayed', async () => {
    const { ctx, id } = await withPreview();
    const order = await world.place(ctx, id);
    const again = await refusal(world.place(ctx, id));
    expect(again).toMatchObject({ code: 'CONFIRMATION_USED', details: { order_code: order.code } });
  });

  it('places one order when 20 requests race', async () => {
    const { ctx, id } = await withPreview();
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => world.place(ctx, id)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const codes = results.flatMap((r) => (r.status === 'rejected' ? [r.reason.code] : []));
    expect(new Set(codes)).toEqual(new Set(['CONFIRMATION_USED']));
    expect(await world.countOrders(ctx)).toBe(1);
  });

  it("does not accept another user's id, and leaves it usable for its owner", async () => {
    const { ctx, id } = await withPreview();
    const other = await world.newUser();
    expect((await refusal(world.place(other, id))).code).toBe('CONFIRMATION_INVALID');
    expect((await world.place(ctx, id)).status).toBe('PLACED');
  });

  it.each<[string, (ctx: AuthContext) => Promise<unknown>]>([
    ['add a dish', (ctx) => world.add(ctx, 'D2707')],
    ['change a quantity', (ctx) => world.cart.setQuantity(ctx, 'D2707', 3)],
    ['remove a dish', (ctx) => world.cart.setQuantity(ctx, 'D2707', 0)],
    ['empty the cart', (ctx) => world.cart.clear(ctx)],
  ])('ends when the cart changes: %s', async (_name, change) => {
    const { ctx, id } = await withPreview();
    await change(ctx);
    expect(await refusal(world.place(ctx, id))).toMatchObject({
      code: 'CONFIRMATION_STALE',
      details: { reason: 'cart_changed' },
    });
  });

  it('is replaced by a newer preview', async () => {
    const { ctx, id } = await withPreview();
    const newer = await world.preview(ctx);
    expect((await refusal(world.place(ctx, id))).details).toEqual({ reason: 'superseded' });
    expect((await world.place(ctx, newer.confirmation_id)).status).toBe('PLACED');
  });

  it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
    [
      'price_changed',
      () => world.changeDish('D2707', { pricePaise: 9300 }),
      () => world.changeDish('D2707', { pricePaise: 9200 }),
    ],
    [
      'item_unavailable',
      () => world.changeDish('D2707', { isAvailable: false }),
      () => world.changeDish('D2707', { isAvailable: true }),
    ],
    ['restaurant_closed', () => world.setOpen('R109', false), () => world.setOpen('R109', true)],
  ])('notices live changes: %s', async (reason, change, undo) => {
    const { ctx, id } = await withPreview();
    await change();
    try {
      expect(await refusal(world.place(ctx, id))).toMatchObject({
        code: 'CONFIRMATION_STALE',
        details: { reason },
      });
      expect(await world.countOrders(ctx)).toBe(0);
    } finally {
      await undo();
    }
  });

  it('notices a new allergy, a moved address and a deleted address', async () => {
    const allergic = await withPreview();
    await world.accounts.updateProfile(inBrowser(allergic.ctx), { allergens: ['gluten'] });
    expect((await refusal(world.place(allergic.ctx, allergic.id))).details).toEqual({
      reason: 'profile_changed',
    });

    const moved = await withPreview();
    const [home] = (await world.accounts.me(moved.ctx)).addresses;
    await world.accounts.updateAddress(inBrowser(moved.ctx), home!.address_id, {
      lat: 12.97,
      lng: 77.59,
    });
    expect((await refusal(world.place(moved.ctx, moved.id))).details).toEqual({
      reason: 'address_changed',
    });

    const deleted = await withPreview();
    const [only] = (await world.accounts.me(deleted.ctx)).addresses;
    await world.accounts.deleteAddress(inBrowser(deleted.ctx), only!.address_id);
    expect((await refusal(world.place(deleted.ctx, deleted.id))).details).toEqual({
      reason: 'address_changed',
    });
  });

  it('expires after 300 seconds', async () => {
    const inTime = await withPreview();
    const late = await withPreview();
    world.wait(300);
    expect((await world.place(inTime.ctx, inTime.id)).status).toBe('PLACED');
    world.wait(1);
    expect((await refusal(world.place(late.ctx, late.id))).code).toBe('CONFIRMATION_EXPIRED');
  });

  it('records refusals in the safety log', async () => {
    const { ctx } = await withPreview();
    await refusal(world.place(ctx, 'made-up'));
    expect(await world.guardrailEvents(ctx, 10)).toMatchObject([
      { kind: 'CONFIRMATION_REJECTED', details: { code: 'CONFIRMATION_INVALID' } },
    ]);
  });
});

describe('budgets and delivery time', () => {
  it('needs a second yes above ₹2,000, without using up the confirmation', async () => {
    const ctx = await world.newUser();
    await world.add(ctx, 'D2707', { quantity: 20 });
    await world.add(ctx, 'D2708', { quantity: 5 });
    const { confirmation_id, required_acknowledgements, bill } = await world.preview(ctx);
    expect(bill.total_inr).toBeGreaterThan(2000);
    expect(required_acknowledgements).toEqual(['HIGH_VALUE_ORDER']);
    expect(await refusal(world.place(ctx, confirmation_id))).toMatchObject({
      code: 'ACK_REQUIRED',
      details: { missing_acknowledgements: ['HIGH_VALUE_ORDER'], total_inr: bill.total_inr },
    });
    const order = await world.place(ctx, confirmation_id, ['HIGH_VALUE_ORDER']);
    expect(order.bill.total_inr).toBe(bill.total_inr);
  });

  it('refuses a stated budget that fees push over, and suggests what does fit', async () => {
    const ctx = await world.newUser({ diet: 'veg', allergens: ['peanut'] });
    await world.add(ctx, 'D2707'); // ₹92, but ₹120.60 in total
    const tooMuch = await refusal(world.preview(ctx, { max_total_inr: 120 }));
    expect(tooMuch).toMatchObject({
      code: 'BUDGET_EXCEEDED',
      details: { total_inr: 120.6, max_total_inr: 120, over_by_inr: 0.6 },
    });
    expect((await world.preview(ctx, { max_total_inr: 120.6 })).bill.total_inr).toBe(120.6);
  });

  it('only suggests safe dishes that meet the limits', async () => {
    const ctx = await world.newUser({ diet: 'veg', allergens: ['peanut'] });
    const { items } = await world.catalog.menu(ctx, 'R007', menuInput.parse({}));
    const [pricey] = items.toSorted((a, b) => b.estimated_total_inr - a.estimated_total_inr);
    await world.add(ctx, pricey!.dish_id);
    const budget = await refusal(world.preview(ctx, { max_total_inr: 200 }));
    const slow = await refusal(world.preview(ctx, { max_eta_minutes: 28 }));
    expect([budget.code, slow.code]).toEqual(['BUDGET_EXCEEDED', 'ETA_EXCEEDED']);

    const cheaper = budget.details.suggestions as Alternative[];
    const faster = slow.details.fastest_alternatives as Alternative[];
    expect([cheaper.length, faster.length]).toEqual([3, 3]);
    expect(cheaper.every((s) => s.estimated_total_inr <= 200)).toBe(true);
    expect(faster.every((s) => s.eta_minutes <= 28)).toBe(true);
    for (const { dish_id } of [...cheaper, ...faster])
      expect((await world.catalog.dish(ctx, dish_id)).safe_for_you).toBe(true);
  });

  it('asks about the usual budget only when no budget is stated', async () => {
    const ctx = await world.newUser({ budget: 100 });
    await world.add(ctx, 'D2707');
    const stated = await world.preview(ctx, { max_total_inr: 150 });
    expect(stated.required_acknowledgements).toEqual([]);
    const { confirmation_id, required_acknowledgements } = await world.preview(ctx);
    expect(required_acknowledgements).toEqual(['OVER_DEFAULT_BUDGET']);
    expect((await refusal(world.place(ctx, confirmation_id))).code).toBe('ACK_REQUIRED');
    expect((await world.place(ctx, confirmation_id, ['OVER_DEFAULT_BUDGET'])).status).toBe(
      'PLACED',
    );
  });

  it('checks allergies mentioned only in this request', async () => {
    const ctx = await world.newUser();
    await world.add(ctx, 'D2708'); // Dabeli, contains peanut
    const refused = await refusal(world.preview(ctx, { exclude_allergens: ['nuts'] }));
    expect(refused).toMatchObject({
      code: 'ALLERGEN_CONFLICT',
      details: { sources: { peanut: 'request' } },
    });
  });
});

it('survives a user doing everything at once', async () => {
  const ctx = await world.newUser();
  await world.add(ctx, 'D2707');
  const results = await Promise.allSettled(
    Array.from({ length: 24 }, async (_, i) => {
      if (i % 3 === 0) return world.add(ctx, 'D2707');
      const { confirmation_id } = await world.preview(ctx);
      return i % 3 === 1 ? confirmation_id : world.place(ctx, confirmation_id);
    }),
  );
  const unexpected = results.flatMap((r) =>
    r.status === 'rejected' && !['CONFIRMATION_STALE', 'CART_EMPTY'].includes(r.reason.code)
      ? [r.reason]
      : [],
  );
  expect(unexpected).toEqual([]);
});
