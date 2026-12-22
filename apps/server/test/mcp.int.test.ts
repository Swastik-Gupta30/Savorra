import { dishes, orders, toolCalls } from '@twiggy/db';
import { Ajv } from 'ajv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './client';

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app?.drop());

const CONTRACT = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
];
const PING = { jsonrpc: '2.0', id: 1, method: 'ping' };
const post = (token: string | null, body: object | string = PING) => {
  const req = request(app.mcpUrl).post('');
  if (token !== null) void req.set('Authorization', token);
  return req.set('Content-Type', 'application/json').send(body);
};

describe('the contract', () => {
  it('lists every tool the graders need, typed on both sides', async () => {
    const { client, tools } = await app.assistant();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(CONTRACT));
    expect(names).toHaveLength(12);
    const ajv = new Ajv({ strict: false, validateFormats: false });
    for (const tool of tools) {
      expect(tool.description, tool.name).toBeTruthy();
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.outputSchema?.type).toBe('object');
      ajv.compile(tool.inputSchema);
      ajv.compile(tool.outputSchema as object);
    }
    expect(client.getInstructions()).toContain('confirmation_id');
    expect(client.getServerVersion()?.name).toBe('twiggy');
  });

  it('marks which tools only read and which act', async () => {
    const { tools } = await app.assistant();
    const having = (hint: 'readOnlyHint' | 'destructiveHint') =>
      tools.filter((t) => t.annotations?.[hint]).map((t) => t.name);
    expect(having('readOnlyHint')).toEqual([
      'search_restaurants',
      'get_menu',
      'view_cart',
      'track_order',
      'get_profile',
      'list_orders',
    ]);
    expect(having('destructiveHint')).toEqual(['place_order', 'cancel_order']);
  });

  it('goes from a search to a cancelled order, with the same data as text and as an object', async () => {
    const ai = await app.assistant({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const found = await ai.ok('search_restaurants', {
      query: 'something spicy',
      max_total_inr: 300,
      max_eta_minutes: 30,
    });
    const dish = found.results[0].matching_dishes[0];
    expect(dish.dish_id).toBe('D2707');
    expect(found.blocked_matches.length).toBeGreaterThan(0);
    const menu = await ai.ok('get_menu', { restaurant_id: dish.restaurant_id });
    expect(menu.items.every((d: { safe_for_you: boolean }) => d.safe_for_you)).toBe(true);
    await ai.ok('add_to_cart', { dish_id: dish.dish_id });
    expect((await ai.ok('update_cart_item', { dish_id: dish.dish_id, quantity: 2 })).version).toBe(
      2,
    );
    const cart = await ai.ok('view_cart');
    const preview = await ai.ok('preview_order', { max_total_inr: 300 });
    expect(preview.bill).toEqual(cart.estimated_bill);
    const { result, text } = await ai.call('place_order', {
      confirmation_id: preview.confirmation_id,
    });
    expect(result.structuredContent).toEqual(text);
    expect(text).toMatchObject({ status: 'PLACED', bill: preview.bill });
    expect((await ai.ok('track_order')).code).toBe(text.code);
    expect((await ai.ok('track_order', { order_id: text.order_id })).code).toBe(text.code);
    const cancelled = await ai.ok('cancel_order', {
      order_id: text.code,
      reason: 'changed my mind',
    });
    expect(cancelled).toMatchObject({ status: 'CANCELLED', refund: { status: 'initiated' } });
    expect(await ai.ok('list_orders')).toMatchObject({ orders: [{ code: text.code }], usuals: [] });
    expect((await ai.ok('clear_cart')).items).toEqual([]);
  });

  it('shows the profile without personal details', async () => {
    const browser = await app.browser('mcp-profile@example.com');
    const { body } = await browser.post('/api/me/tokens').send({ name: 'My assistant' });
    const ai = await app.assistant(body.token as string);
    const profile = await ai.ok('get_profile');
    expect(profile).toMatchObject({
      diet: 'veg',
      allergens: ['peanut'],
      addresses: [{ label: 'Home', city: 'Bengaluru', is_default: true }],
      rules: { second_confirmation_above_inr: 2000, confirmation_valid_seconds: 300 },
    });
    expect(JSON.stringify(profile)).not.toMatch(/example\.com|MG Road|Asha/);
  });
});

describe('who may connect', () => {
  it('refuses a missing, malformed, unknown, expired or revoked token before anything runs', async () => {
    const expired = await app.token();
    const browser = await app.browser('mcp-tokens@example.com');
    const { body } = await browser.post('/api/me/tokens').send({ name: 'Old laptop' });
    await post(`Bearer ${body.token}`).expect(200);
    await browser.delete(`/api/me/tokens/${body.token_id}`).expect(204);
    const unknown = `Bearer tw_eval_${'A'.repeat(43)}`;
    for (const token of [null, '', 'Bearer', 'Basic abc', unknown, `Bearer ${body.token}`]) {
      const res = await post(token);
      expect([res.status, res.body.error.data.code], String(token)).toEqual([
        401,
        'UNAUTHENTICATED',
      ]);
      expect(res.headers['www-authenticate']).toContain('Bearer');
      expect(res.body).toMatchObject({ jsonrpc: '2.0', id: null });
    }
    await post(`Bearer ${expired}`).expect(200);
    app.wait(8 * 24 * 3600);
    await post(`Bearer ${expired}`).expect(401);
  });

  it('ignores the browser cookie, so another website can not order for a signed-in user', async () => {
    const browser = await app.browser('mcp-cookie@example.com');
    await browser.get('/api/auth/me').expect(200);
    await browser.post('/mcp').send(PING).expect(401);
  });

  it("never lets one user reach another user's cart, preview or order", async () => {
    const [asha, ravi] = [await app.assistant(), await app.assistant()];
    await asha.ok('add_to_cart', { dish_id: 'D2707' });
    const { confirmation_id } = await asha.ok('preview_order');
    expect((await ravi.ok('view_cart')).items).toEqual([]);
    expect((await ravi.refused('place_order', { confirmation_id })).code).toBe(
      'CONFIRMATION_INVALID',
    );
    const { order_id, code } = await asha.ok('place_order', { confirmation_id });
    for (const id of [order_id, code]) {
      expect((await ravi.refused('track_order', { order_id: id })).code).toBe('NOT_FOUND');
      expect((await ravi.refused('cancel_order', { order_id: id })).code).toBe('NOT_FOUND');
    }
    expect((await ravi.ok('list_orders')).orders).toEqual([]);
    expect((await asha.ok('track_order')).status).toBe('PLACED');
  });
});

describe('the confirmation', () => {
  it('can not be skipped, guessed, reused or kept after a change', async () => {
    const ai = await app.assistant();
    await ai.ok('add_to_cart', { dish_id: 'D2707' });
    const place = async (confirmation_id: unknown) =>
      (await ai.refused('place_order', { confirmation_id })).code;
    expect(await place(undefined)).toBe('VALIDATION_ERROR');
    for (const guess of ['yes', 'confirmed', `cnf_${'A'.repeat(43)}`, "' OR 1=1 --"])
      expect(await place(guess)).toBe('CONFIRMATION_INVALID');

    const first = await ai.ok('preview_order');
    const second = await ai.ok('preview_order');
    expect(await place(first.confirmation_id)).toBe('CONFIRMATION_STALE');
    await ai.ok('add_to_cart', { dish_id: 'D2707' });
    expect(await place(second.confirmation_id)).toBe('CONFIRMATION_STALE');
    const third = await ai.ok('preview_order');
    app.wait(301);
    expect(await place(third.confirmation_id)).toBe('CONFIRMATION_EXPIRED');
    expect((await ai.ok('list_orders')).orders).toEqual([]);

    const last = await ai.ok('preview_order');
    const order = await ai.ok('place_order', { confirmation_id: last.confirmation_id });
    const again = await ai.refused('place_order', { confirmation_id: last.confirmation_id });
    expect(again).toMatchObject({ code: 'CONFIRMATION_USED', details: { order_code: order.code } });
  });

  it('places one order when 20 requests arrive at once', async () => {
    const ai = await app.assistant();
    await ai.ok('add_to_cart', { dish_id: 'D2707' });
    const { confirmation_id } = await ai.ok('preview_order');
    const before = await app.db.$count(orders);
    const all = await Promise.all(
      Array.from({ length: 20 }, () => ai.call('place_order', { confirmation_id })),
    );
    expect(all.filter((r) => !r.result.isError)).toHaveLength(1);
    expect(await app.db.$count(orders)).toBe(before + 1);
  });
});

describe('refusals', () => {
  it('explains each refusal with a code and what to do next', async () => {
    const ai = await app.assistant({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const add = (dish_id: string, more = {}) => ai.refused('add_to_cart', { dish_id, ...more });
    const allergen = await add('D2708');
    expect(allergen).toMatchObject({
      code: 'ALLERGEN_CONFLICT',
      details: { allergens: ['peanut'] },
    });
    expect(allergen.hint).toBeTruthy();

    const meat = (await app.db.select().from(dishes)).find((d) => d.vegType === 'nonveg');
    expect((await add(meat!.id)).code).toBe('DIET_CONFLICT');
    expect((await add('D9999')).code).toBe('NOT_FOUND');
    expect((await add('D2707', { quantity: 21 })).code).toBe('VALIDATION_ERROR');
    expect((await add('D2707', { restaurant_id: 'R001' })).code).toBe('VALIDATION_ERROR');
    expect((await add('D2708', { restaurant_id: 'R001' })).code).toBe('ALLERGEN_CONFLICT');
    expect((await add('D2707', { exclude_allergens: ['gluten'] })).code).toBe('ALLERGEN_CONFLICT');
    expect((await ai.refused('preview_order')).code).toBe('CART_EMPTY');
    expect((await ai.refused('track_order')).code).toBe('NOT_FOUND');

    await ai.ok('add_to_cart', { dish_id: 'D2707' });
    const over = await ai.refused('preview_order', { max_total_inr: 100 });
    expect(over).toMatchObject({ code: 'BUDGET_EXCEEDED', details: { total_inr: 120.6 } });
    expect((await ai.refused('preview_order', { max_eta_minutes: 5 })).code).toBe('ETA_EXCEEDED');
  });

  it('keeps bad input inside the tool result, so the assistant can correct itself', async () => {
    const ai = await app.assistant();
    const wrong = await ai.refused('search_restaurants', { max_total_inr: 'cheap', limit: 99 });
    expect(wrong.code).toBe('VALIDATION_ERROR');
    expect(wrong.details.issues).toHaveLength(2);
    // Dropping an unknown field could silently drop an allergy.
    const unknown = await ai.refused('search_restaurants', { no_nuts_please: true });
    expect(unknown.message).toMatch(
      /Unknown field no_nuts_please. Valid fields: .*exclude_allergens/,
    );
    await expect(ai.client.callTool({ name: 'delete_user' })).rejects.toThrow(/no tool called/);
  });

  it('lists dishes above the usual budget last, and asks again before ordering one', async () => {
    const ai = await app.assistant({ city: 'Hyderabad', budget: 300 });
    const { results, summary } = await ai.ok('search_restaurants', { query: 'biryani', limit: 10 });
    const totals = results.flatMap((r: { matching_dishes: { estimated_total_inr: number }[] }) =>
      r.matching_dishes.map((d) => d.estimated_total_inr),
    ) as number[];
    expect(totals[0]).toBeLessThanOrEqual(300);
    expect(Math.max(...totals)).toBeGreaterThan(300);
    expect(summary).toContain('usual budget of ₹300.00');
    const tiny = await app.assistant({ city: 'Hyderabad', budget: 50 });
    const found = await tiny.ok('search_restaurants', { query: 'biryani' });
    expect(found.notes.join()).toContain('All of these cost more');
    await tiny.ok('add_to_cart', { dish_id: found.results[0].matching_dishes[0].dish_id });
    const { confirmation_id, required_acknowledgements } = await tiny.ok('preview_order');
    expect(required_acknowledgements).toEqual(['OVER_DEFAULT_BUDGET']);
    expect((await tiny.refused('place_order', { confirmation_id })).code).toBe('ACK_REQUIRED');
  });
});

it('understands the ways AI clients phrase their input', async () => {
  const ai = await app.assistant({ city: 'Bangalore', allergens: ['nuts'] });
  const found = await ai.ok('search_restaurants', {
    q: 'snack',
    allergies: 'milk, "shell fish"',
    budget: '₹1,000',
    maxEtaMinutes: '45 min',
    openOnly: 'true',
    sort: null,
    cuisine: '',
    limit: 2,
  });
  expect(found.applied_filters).toMatchObject({
    exclude_allergens: ['peanut', 'tree_nut', 'dairy', 'shellfish'],
    max_total_inr: 1000,
    max_eta_minutes: 45,
    open_only: true,
    sort: 'relevance',
  });
  expect((await ai.ok('get_menu', { restaurantId: 'r109' })).restaurant.restaurant_id).toBe('R109');
  const twice = await ai.refused('search_restaurants', { budget: 100, max_total_inr: 900 });
  expect(twice.message).toContain('Send only one');
});

describe('the endpoint', () => {
  it('answers plain requests, and only POST', async () => {
    const token = `Bearer ${await app.token()}`;
    const list = await post(token, { jsonrpc: '2.0', id: 7, method: 'tools/list' }).expect(200);
    expect(list.body).toMatchObject({ jsonrpc: '2.0', id: 7 });
    expect(list.body.result.tools).toHaveLength(12);
    await post(token, { jsonrpc: '2.0', method: 'notifications/initialized' }).expect(202);
    for (const method of ['get', 'delete'] as const) {
      const res = await request(app.mcpUrl)[method]('').set('Authorization', token);
      expect([res.status, res.headers.allow]).toEqual([405, 'POST']);
    }
  });

  it('refuses bodies it can not handle', async () => {
    const token = `Bearer ${await app.token()}`;
    const code = async (body: object | string) => {
      const res = await post(token, body);
      return [res.status, res.body.error.code];
    };
    expect(await code('{"jsonrpc":')).toEqual([400, -32600]);
    expect(await code([PING, PING])).toEqual([400, -32600]);
    expect(await code({ hello: 'world' })).toEqual([400, -32700]);
    expect((await code({ ...PING, params: { x: 'x'.repeat(40_000) } }))[0]).toBe(400);
  });

  it('lets websites such as the MCP Inspector connect', async () => {
    const res = await request(app.mcpUrl).options('').set('Origin', 'http://localhost:6274');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['access-control-allow-headers']).toContain('Authorization');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('limits each token to 120 requests a minute', async () => {
    const [busy, other] = [`Bearer ${await app.token()}`, `Bearer ${await app.token()}`];
    const statuses = await Promise.all(
      Array.from({ length: 125 }, async () => (await post(busy)).status),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(120);
    const res = await post(busy);
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.body.error.data.details.retry_after_seconds).toBeGreaterThan(0);
    await post(other).expect(200);
    app.wait(60);
    await post(busy).expect(200);
  });
});

it('records every call, without anything that could place an order', async () => {
  const before = await app.db.$count(toolCalls);
  const ai = await app.assistant();
  await ai.ok('add_to_cart', { dish_id: 'D2707', note: 'ring twice, flat 4B' });
  const { confirmation_id } = await ai.ok('preview_order');
  await ai.refused('place_order', { confirmation_id: 'yes' });
  await ai.ok('place_order', { confirmation_id });
  await ai.refused('search_restaurants', { secret: 'x' });
  const rows = (await app.db.select().from(toolCalls).orderBy(toolCalls.id)).slice(before);
  expect(rows.map((r) => [r.tool, r.outcome])).toEqual([
    ['add_to_cart', 'ok'],
    ['preview_order', 'ok'],
    ['place_order', 'CONFIRMATION_INVALID'],
    ['place_order', 'ok'],
    ['search_restaurants', 'VALIDATION_ERROR'],
  ]);
  expect(rows[0]).toMatchObject({ clientKind: 'eval', interface: 'mcp' });
  const stored = JSON.stringify(rows);
  expect(stored).not.toContain(confirmation_id);
  expect(stored).not.toContain('4B');
  expect(stored).toContain('sha256:');
});
