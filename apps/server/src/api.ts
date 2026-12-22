import { TwiggyError, type Services } from '@twiggy/core';
import {
  addToCartInput,
  addressInput,
  addressPatch,
  cancelOrderInput,
  createTokenInput,
  dishId,
  evalTokenInput,
  listOrdersInput,
  loginInput,
  menuInput,
  placeOrderInput,
  previewInput,
  profilePatch,
  restaurantId,
  searchInput,
  signupInput,
  updateCartItemInput,
} from '@twiggy/schemas';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { ServerConfig } from './config';
import { LIMITS, assertSameOrigin, createAuth, parse, readCookie } from './http';

const eventsQuery = z.object({ limit: z.int().min(1).max(100).default(20) });

/** Query strings are text: turns "a,b" into lists, "3" into numbers and "true" into booleans. */
function query(req: Request): Record<string, unknown> {
  const LISTS = new Set(['cuisine', 'course', 'tags', 'exclude_allergens']);
  const TEXT = new Set(['q', 'query', 'cursor', 'status', 'sort', 'diet', 'address_id']);
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(req.query)) {
    const text = String(raw);
    if (text === '') continue;
    if (LISTS.has(key)) out[key] = text.split(',').map((s) => s.trim());
    else if (TEXT.has(key)) out[key === 'q' ? 'query' : key] = text;
    else if (text === 'true' || text === 'false') out[key] = text === 'true';
    else out[key] = Number(text);
  }
  return out;
}

/** Another user's id, a made-up one and a malformed one all get the same answer. */
function uuidParam(req: Request, what: string): string {
  const { success, data } = z.uuid().safeParse(req.params.id);
  if (!success) throw new TwiggyError('NOT_FOUND', `You have no such ${what}.`);
  return data;
}

export function createApi(services: Services, config: ServerConfig): Router {
  const api = Router();
  const { accounts, catalog, cart, checkout, orders } = services;
  const { user, limit, clientKey, setSession, clearSession } = createAuth(services, config);

  // ---------- Test tokens (the graders' contract) ----------

  api.post('/eval/token', async (req, res) => {
    await limit(res, `eval-ip:${clientKey(req)}`, LIMITS.evalTokenPerIp);
    const input = parse(evalTokenInput, req.body);
    const today = await services.countRequest('eval-day', LIMITS.evalTokenPerDay);
    // There is no scheduled job, so the day's first token also cleans up old data.
    if (today.first)
      await accounts
        .deleteOldData()
        .catch((error: unknown) => console.error('Cleanup failed:', error));
    const created = await accounts.createEvalUser(input);
    res.status(201).json({ ...created, mcp_url: `${config.publicUrl}/mcp` });
  });

  // ---------- Accounts ----------

  api.post('/auth/signup', async (req, res) => {
    assertSameOrigin(req);
    await limit(res, `login:${clientKey(req)}`, LIMITS.login);
    const { token, account } = await accounts.signup(parse(signupInput, req.body));
    setSession(res, token);
    res.status(201).json(account);
  });
  api.post('/auth/login', async (req, res) => {
    assertSameOrigin(req);
    await limit(res, `login:${clientKey(req)}`, LIMITS.login);
    const { token, account } = await accounts.login(parse(loginInput, req.body));
    setSession(res, token);
    res.json(account);
  });
  api.post(
    '/auth/logout',
    user(async (ctx, _req, res) => {
      await accounts.logout(ctx);
      clearSession(res);
    }),
  );
  api.get(
    '/auth/me',
    user((ctx, req, res) => {
      const session = readCookie(req);
      if (ctx.kind === 'session' && session) setSession(res, session); // sliding expiry
      return accounts.me(ctx);
    }),
  );

  api.get(
    '/me/profile',
    user(async (ctx) => (await accounts.me(ctx)).profile),
  );
  api.patch(
    '/me/profile',
    user((ctx, req) => accounts.updateProfile(ctx, parse(profilePatch, req.body))),
  );

  api.get(
    '/me/addresses',
    user(async (ctx) => (await accounts.me(ctx)).addresses),
  );
  api.post(
    '/me/addresses',
    user((ctx, req, res) => {
      res.status(201);
      return accounts.addAddress(ctx, parse(addressInput, req.body));
    }),
  );
  api.patch(
    '/me/addresses/:id',
    user((ctx, req) =>
      accounts.updateAddress(ctx, uuidParam(req, 'address'), parse(addressPatch, req.body)),
    ),
  );
  api.delete(
    '/me/addresses/:id',
    user((ctx, req) => accounts.deleteAddress(ctx, uuidParam(req, 'address'))),
  );

  api.get(
    '/me/tokens',
    user((ctx) => accounts.listTokens(ctx)),
  );
  api.post(
    '/me/tokens',
    user(async (ctx, req, res) => {
      const created = await accounts.createToken(ctx, parse(createTokenInput, req.body));
      res.status(201);
      return { ...created, mcp_url: `${config.publicUrl}/mcp` };
    }),
  );
  api.delete(
    '/me/tokens/:id',
    user((ctx, req) => accounts.revokeToken(ctx, uuidParam(req, 'token'))),
  );

  api.get(
    '/me/usuals',
    user((ctx) => orders.usuals(ctx)),
  );
  api.get(
    '/me/guardrail-events',
    user((ctx, req) => services.guardrailEvents(ctx, parse(eventsQuery, query(req)).limit)),
  );

  // ---------- Catalog ----------

  api.get('/cities', (_req, res) => {
    res.json(catalog.cities());
  });
  api.get(
    '/restaurants',
    user((ctx, req) => catalog.search(ctx, parse(searchInput, query(req)))),
  );
  api.get(
    '/restaurants/:id',
    user(async (ctx, req) => {
      const id = parse(restaurantId, req.params.id);
      return (await catalog.menu(ctx, id, parse(menuInput, {}))).restaurant;
    }),
  );
  api.get(
    '/restaurants/:id/menu',
    user((ctx, req) =>
      catalog.menu(ctx, parse(restaurantId, req.params.id), parse(menuInput, query(req))),
    ),
  );
  api.get(
    '/dishes/:id',
    user((ctx, req) => catalog.dish(ctx, parse(dishId, req.params.id))),
  );

  // ---------- Cart ----------

  api.get(
    '/cart',
    user((ctx) => cart.view(ctx)),
  );
  api.delete(
    '/cart',
    user((ctx) => cart.clear(ctx)),
  );
  api.post(
    '/cart/items',
    user((ctx, req) => cart.add(ctx, parse(addToCartInput, req.body))),
  );
  api.patch(
    '/cart/items/:id',
    user((ctx, req) =>
      cart.setQuantity(
        ctx,
        parse(dishId, req.params.id),
        parse(updateCartItemInput, req.body).quantity,
      ),
    ),
  );
  api.delete(
    '/cart/items/:id',
    user((ctx, req) => cart.setQuantity(ctx, parse(dishId, req.params.id), 0)),
  );

  // ---------- Checkout and orders ----------

  api.post(
    '/checkout/preview',
    user((ctx, req) => checkout.preview(ctx, parse(previewInput, req.body))),
  );
  api.get(
    '/orders',
    user((ctx, req) => orders.list(ctx, parse(listOrdersInput, query(req)))),
  );
  api.post(
    '/orders',
    user(async (ctx, req, res) => {
      const order = await checkout.place(ctx, parse(placeOrderInput, req.body));
      res.status(201);
      return order;
    }),
  );
  api.get(
    '/orders/:id',
    user((ctx, req) => orders.get(ctx, String(req.params.id))),
  );
  api.post(
    '/orders/:id/cancel',
    user((ctx, req) =>
      orders.cancel(ctx, String(req.params.id), parse(cancelOrderInput, req.body).reason),
    ),
  );

  return api;
}
