import {
  accountOut,
  cartOut,
  dishOut,
  evalTokenOut,
  menuOut,
  orderListOut,
  orderOut,
  previewOut,
  restaurantOut,
  searchOut,
} from '@twiggy/schemas';
import request from 'supertest';
import { connect } from '@twiggy/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { readConfig } from '../src/config';
import { ORIGIN, startApp, type TestApp } from './client';

let server: TestApp;
beforeAll(async () => {
  server = await startApp();
});
afterAll(() => server?.drop());

const code = (res: request.Response) => [res.status, res.body.error?.code];

describe('health', () => {
  it('answers without touching the database, and reports the dataset', async () => {
    const alive = await request(server.app).get('/healthz');
    expect([alive.status, alive.body]).toEqual([200, { status: 'ok' }]);
    const ready = await request(server.app).get('/readyz');
    expect([ready.status, ready.body]).toEqual([
      200,
      { status: 'ok', dataset: 'twiggy_genie_v1', restaurants: 120, dishes: 3000 },
    ]);
  });
});

describe('an order from start to finish', () => {
  it('matches the documented contract at every step', async () => {
    const created = await request(server.app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    expect(created.status).toBe(201);
    expect(evalTokenOut.strict().parse(created.body).mcp_url).toBe('http://localhost:3000/mcp');
    const api = (path: string) =>
      request(server.app).get(path).auth(created.body.token, { type: 'bearer' });
    const send = (path: string, body: object = {}) =>
      request(server.app).post(path).auth(created.body.token, { type: 'bearer' }).send(body);

    accountOut.strict().parse((await api('/api/auth/me').expect(200)).body);
    const search = await api(
      '/api/restaurants?spice_min=3&max_eta_minutes=30&max_total_inr=300',
    ).expect(200);
    const { results, excluded_summary, blocked_matches } = searchOut.strict().parse(search.body);
    expect(results.map((r) => r.matching_dishes.map((d) => d.dish_id))).toEqual([['D2707']]);
    expect(excluded_summary).toEqual({
      out_of_area: 0,
      closed: 50,
      unavailable: 0,
      not_matching: 0,
      over_budget: 205,
      spice: 179,
      over_eta: 63,
      diet: 0,
      allergen: 2,
    });
    expect(blocked_matches.map((b) => b.name).sort()).toEqual([
      'Dabeli (Regular)',
      'Vada Pav (Large)',
    ]);
    expect(search.text).not.toMatch(/D2708|D2712/); // named, but no id to order them with

    const menu = menuOut.strict().parse((await api('/api/restaurants/r109/menu').expect(200)).body);
    expect(menu.items.every((d) => d.safe_for_you)).toBe(true);
    expect(menu.hidden_unsafe_count).toBeGreaterThan(0);
    const all = await api('/api/restaurants/R109/menu?include_unsafe=true&course=snack').expect(
      200,
    );
    expect(all.body.items.some((d: { safe_for_you: boolean }) => !d.safe_for_you)).toBe(true);
    restaurantOut.parse((await api('/api/restaurants/R109').expect(200)).body);
    dishOut.strict().parse((await api('/api/dishes/D2707').expect(200)).body);

    cartOut.strict().parse((await send('/api/cart/items', { dish_id: 'D2707' }).expect(200)).body);
    const preview = await send('/api/checkout/preview', { max_total_inr: 300 }).expect(200);
    const { confirmation_id } = previewOut.strict().parse(preview.body);
    const placed = await send('/api/orders', { confirmation_id }).expect(201);
    const { code: orderCode } = orderOut.strict().parse(placed.body);
    orderListOut.strict().parse((await api('/api/orders').expect(200)).body);
    orderOut.strict().parse((await api(`/api/orders/${orderCode}`).expect(200)).body);
    const cancelled = await send(`/api/orders/${orderCode}/cancel`).expect(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', refund: { amount_inr: 120.6 } });
    expect((await api('/api/me/usuals').expect(200)).body).toEqual([]);
  });
});

describe('signing in', () => {
  it('needs a valid token in the right place', async () => {
    const token = await server.token();
    const me = () => request(server.app).get('/api/auth/me');
    expect(code(await me())).toEqual([401, 'UNAUTHENTICATED']);
    for (const header of ['Bearer', 'Bearer nope', `Basic ${token}`, token])
      expect(code(await me().set('Authorization', header))).toEqual([401, 'UNAUTHENTICATED']);
    expect(code(await me().set('Cookie', `twg_session=${token}`))).toEqual([
      401,
      'UNAUTHENTICATED',
    ]);
    const refused = await me();
    expect(refused.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(refused.body.error.hint).toMatch(/eval\/token/);
    expect((await me().set('Authorization', `Bearer ${token}`)).status).toBe(200);
  });

  it('gives browsers a protected cookie, which stops working after logout', async () => {
    const browser = await server.browser('cookie@example.com');
    const me = await browser.get('/api/auth/me').expect(200);
    expect(me.headers['set-cookie']?.[0]).toMatch(
      /^twg_session=tw_ses_[\w-]{43}; Max-Age=604800; Path=\/; Expires=[^;]+; HttpOnly; SameSite=Lax$/,
    );
    const cookie = String(me.headers['set-cookie']?.[0]).split(';')[0] as string;
    const session = cookie.replace('twg_session=', '');
    const asBearer = await request(server.app)
      .get('/api/auth/me')
      .auth(session, { type: 'bearer' });
    expect(asBearer.status).toBe(401);
    await browser.post('/api/auth/logout').expect(204);
    expect((await request(server.app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
    await browser
      .post('/api/auth/login')
      .send({ email: 'cookie@example.com', password: 'correct horse battery' })
      .expect(200);
    await browser.get('/api/auth/me').expect(200);
  });

  it('ignores requests other websites make with the cookie', async () => {
    const browser = await server.browser('csrf@example.com');
    const attack = () => browser.post('/api/cart/items');
    const dish = { dish_id: 'D2707' };
    expect(code(await attack().set('Origin', 'https://evil.test').send(dish))).toEqual([
      403,
      'FORBIDDEN',
    ]);
    expect(code(await attack().set('Origin', 'null').send(dish))).toEqual([403, 'FORBIDDEN']);
    expect(code(await attack().type('text/plain').send(JSON.stringify(dish)))).toEqual([
      400,
      'VALIDATION_ERROR',
    ]);
    await attack().send(dish).expect(200);
    const login = await request(server.app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.test')
      .send({ email: 'csrf@example.com', password: 'correct horse battery' });
    expect(code(login)).toEqual([403, 'FORBIDDEN']);
  });

  it('lets only the browser change the profile, addresses and tokens', async () => {
    const [client, browser] = [await server.client(), await server.browser('settings@example.com')];
    const address = { label: 'Work', line1: '1 Main St', city: 'Pune' };
    const changes = [
      ['patch', '/me/profile', { allergens: [] }],
      ['post', '/me/addresses', address],
      ['post', '/me/tokens', { name: 'mine' }],
    ] as const;
    for (const [method, path, body] of changes) {
      expect(code(await client[method](path, body))).toEqual([403, 'FORBIDDEN']);
      const allowed = await browser[method](`/api${path}`).send(body);
      expect(allowed.status).toBeLessThan(300);
    }
    const [token] = (await browser.get('/api/me/tokens').expect(200)).body;
    expect(JSON.stringify(token)).not.toMatch(/tw_pat_[\w-]{20}/);
    await browser.delete(`/api/me/tokens/${token.token_id}`).expect(204);
  });
});

describe("one user's data is invisible to another", () => {
  it('for every kind of id', async () => {
    const [mine, theirs] = [await server.client(), await server.client()];
    await theirs.post('/cart/items', { dish_id: 'D2707' }).expect(200);
    const { confirmation_id } = (await theirs.post('/checkout/preview').expect(200)).body;
    expect(code(await mine.post('/orders', { confirmation_id }))).toEqual([
      422,
      'CONFIRMATION_INVALID',
    ]);
    const order = (await theirs.post('/orders', { confirmation_id }).expect(201)).body;
    const addressId = (await theirs.get('/me/addresses').expect(200)).body[0].address_id;

    for (const id of [order.order_id, order.code]) {
      expect(code(await mine.get(`/orders/${id}`))).toEqual([404, 'NOT_FOUND']);
      expect(code(await mine.post(`/orders/${id}/cancel`))).toEqual([404, 'NOT_FOUND']);
    }
    expect((await mine.get('/orders')).body.orders).toEqual([]);
    expect((await mine.get('/cart')).body.items).toEqual([]);
    expect((await mine.get('/me/usuals')).body).toEqual([]);
    expect(code(await mine.get(`/restaurants?address_id=${addressId}`))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    await mine.post('/cart/items', { dish_id: 'D2707' }).expect(200);
    expect(code(await mine.post('/checkout/preview', { address_id: addressId }))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    const browser = await server.browser('nosy@example.com');
    for (const path of [`/api/me/addresses/${addressId}`, `/api/me/tokens/${addressId}`])
      expect(code(await browser.delete(path))).toEqual([404, 'NOT_FOUND']);
    expect((await theirs.get(`/orders/${order.code}`)).body.status).toBe('PLACED');
  });
});

describe('bad input', () => {
  it('names the field that is wrong', async () => {
    const res = await request(server.app)
      .post('/api/eval/token')
      .set('X-Forwarded-For', server.newIp())
      .send({ diet: 'carnivore' });
    expect(code(res)).toEqual([400, 'VALIDATION_ERROR']);
    expect(res.body.error.details.issues).toMatchObject([{ path: 'diet' }]);
    expect(res.body.request_id).toBe(res.headers['x-request-id']);
  });

  it('reads a profile sent without a JSON header instead of dropping the allergy', async () => {
    const res = await request(server.app)
      .post('/api/eval/token')
      .set('X-Forwarded-For', server.newIp())
      .type('form')
      .send('{"allergens":["peanut"]}');
    expect(res.body.profile.allergens).toEqual(['peanut']);
  });

  it('never answers with a server error', async () => {
    const client = await server.client();
    const nul = '\u0000';
    const attempts = [
      client.get('/restaurants?limit=abc'),
      client.get('/restaurants?limit=11'),
      client.get('/restaurants?diet=keto'),
      client.get(`/restaurants?address_id=${encodeURIComponent("' OR 1=1")}`),
      client.get('/restaurants/R1/menu'),
      client.get('/restaurants/R999/menu'),
      client.get('/dishes/x'),
      client.get('/orders?cursor=x'),
      client.get(`/orders/${encodeURIComponent(nul)}`),
      client.get('/orders/%E0%A4%A'),
      client.post('/cart/items', { dish_id: 'D2707', quantity: 1.5 }),
      client.post('/cart/items', { dish_id: 'D2707', quantity: 21 }),
      client.post('/cart/items', { dish_id: ['D2707'] }),
      client.patch('/cart/items/D2707', { quantity: 1 }),
      client.post('/orders', { confirmation_id: nul }),
      client.post('/orders', { confirmation_id: 'x', acknowledgements: ['ANYTHING'] }),
      client.post('/orders', {}),
      client.post('/orders/TW-ABCDEF/cancel', { reason: nul }),
      client.get('/nothing/here'),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status, res.text).toBeGreaterThanOrEqual(400);
      expect(res.status, res.text).toBeLessThan(500);
      expect(res.body.error.code).toBeTruthy();
    }
    await client.post('/cart/items', { dish_id: 'D2707', note: `a${nul}b` }).expect(200);
  });

  it('refuses fields it does not know, which could be a misspelled allergy', async () => {
    const client = await server.client({ city: 'Bengaluru' });
    const refusals = await Promise.all([
      client.get('/restaurants?query=chikki&exclude_alergens=peanut'),
      client.get('/restaurants/R109/menu?no_nuts=true'),
      client.post('/cart/items', { dish_id: 'D2707', my_allergy: 'gluten' }),
      client.post('/checkout/preview', { exclude_alergens: ['gluten'] }),
      client.post('/orders', { confirmation_id: 'cnf_x', alergens: ['gluten'] }),
    ]);
    for (const refusal of refusals) {
      expect(code(refusal)).toEqual([400, 'VALIDATION_ERROR']);
      expect(refusal.body.error.message).toMatch(/Unrecognized key: "/);
    }
    // The graders' endpoint is the one exception: their tests may send more than was agreed.
    await request(server.app)
      .post('/api/eval/token')
      .set('X-Forwarded-For', server.newIp())
      .send({ diet: 'veg', name: 'Grader' })
      .expect((res) => expect(res.status).toBeLessThan(300));
  });

  it('refuses broken and oversized JSON', async () => {
    const post = (body: string) =>
      request(server.app).post('/api/eval/token').type('json').send(body);
    expect(code(await post('{"diet":'))).toEqual([400, 'VALIDATION_ERROR']);
    expect(code(await post(JSON.stringify({ x: 'a'.repeat(40_000) })))).toEqual([
      400,
      'VALIDATION_ERROR',
    ]);
  });
});

describe('rate limits', () => {
  it('stops guessing passwords from one address, and recovers', async () => {
    const ip = server.newIp();
    const guess = () =>
      request(server.app)
        .post('/api/auth/login')
        .set({ 'X-Forwarded-For': ip, Origin: ORIGIN, Host: 'app.test' })
        .send({ email: 'x@example.com', password: 'guess' });
    const first = await guess();
    expect(first.headers).toMatchObject({ 'ratelimit-limit': '10', 'ratelimit-remaining': '9' });
    for (let i = 0; i < 9; i += 1) expect((await guess()).status).toBe(401);
    const stopped = await guess();
    expect(code(stopped)).toEqual([429, 'RATE_LIMITED']);
    const seconds = Number(stopped.headers['retry-after']);
    expect(stopped.body.error.details.retry_after_seconds).toBe(seconds);
    server.wait(seconds);
    expect((await guess()).status).toBe(401);
  });
});

it('keeps personal data out of the logs and the answer when the database is down', async () => {
  const { db, close } = connect('postgres://nobody@127.0.0.1:1/none');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const app = createApp({ db, config: readConfig({}) });
  const res = await request(app)
    .post('/api/auth/login')
    .set({ Origin: ORIGIN, Host: 'app.test' })
    .send({ email: 'private@example.com', password: 'secret password' });
  const me = await request(app)
    .get('/api/auth/me')
    .auth(`tw_eval_${'A'.repeat(43)}`, { type: 'bearer' });
  const logged = log.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
  log.mockRestore();
  for (const failed of [res, me]) {
    expect(code(failed)).toEqual([500, 'INTERNAL']);
    expect(failed.body.error.details).toEqual({});
    expect(logged).toContain(failed.body.request_id);
  }
  expect(logged).not.toMatch(/private@|secret|params|insert into/i);
  expect((await request(app).get('/readyz')).status).toBe(503);
  expect((await request(app).get('/healthz')).status).toBe(200);
  await close();
});

it('sends security headers and no server details', async () => {
  const { headers } = await request(server.app).get('/api/cities').expect(200);
  expect(headers).toMatchObject({
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'cache-control': 'no-store',
  });
  expect(headers['x-powered-by']).toBeUndefined();
});
