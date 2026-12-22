import { addresses, orders, users } from '@twiggy/db';
import { signupInput, evalTokenInput } from '@twiggy/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../src/index';
import { createWorld, inBrowser, refusal, type World } from './world';

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world?.drop());

const DAY = 24 * 3600;
let people = 0;
const signup = (over: object = {}) => {
  people += 1;
  return world.accounts.signup(
    signupInput.parse({
      email: `person${people}@example.com`,
      password: 'correct horse battery',
      display_name: 'Asha',
      diet: 'veg',
      allergens: ['peanuts'],
      address: { label: 'Home', line1: '12 MG Road', city: 'Bangalore' },
      ...over,
    }),
  );
};
const session = async (over: object = {}) =>
  (await world.accounts.authenticate((await signup(over)).token)) as AuthContext;

describe('test tokens', () => {
  it.each([
    [{}, { diet: 'nonveg', allergens: [], default_budget_inr: null, city: 'Bengaluru' }],
    [
      { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 },
      { diet: 'veg', allergens: ['peanut'], default_budget_inr: 500, city: 'Bengaluru' },
    ],
    [
      { diet: 'Vegetarian', allergens: ['nuts', 'mushroom'], city: 'bombay', budget: '0.001' },
      {
        diet: 'veg',
        allergens: ['peanut', 'tree_nut'],
        custom_allergen_terms: ['mushroom'],
        default_budget_inr: 0.01,
        city: 'Mumbai',
      },
    ],
    [{ allergens: 'peanut, soya' }, { allergens: ['peanut', 'soy'], custom_allergen_terms: [] }],
    [
      { diet: 'vegan', allergens: null, city: 'New Delhi', budget: 1e12 },
      { diet: 'veg', allergens: ['dairy', 'egg'], default_budget_inr: 2e7, city: 'Delhi' },
    ],
  ])('%j', async (input, profile) => {
    const created = await world.accounts.createEvalUser(evalTokenInput.parse(input));
    expect(created.profile).toMatchObject(profile);
    expect(created.profile.address).toMatchObject({ label: 'City centre', is_default: true });
    expect(created.token).toMatch(/^tw_eval_[\w-]{43}$/);
    const ctx = await world.accounts.authenticate(created.token);
    expect(ctx).toMatchObject({ userId: created.user_id, kind: 'eval' });
  });

  it.each([{ diet: 'keto' }, { city: 'Paris' }, { budget: -5 }, { allergens: [1] }])(
    'refuses %j instead of guessing',
    (input) => {
      expect(evalTokenInput.safeParse(input).success).toBe(false);
    },
  );
});

describe('tokens and sessions', () => {
  it('stops accepting expired, revoked and made-up tokens', async () => {
    const { token } = await signup();
    const ctx = (await world.accounts.authenticate(token))!;
    const pat = await world.accounts.createToken(ctx, { name: 'Claude', ttl_days: 1 });
    expect((await world.accounts.authenticate(pat.token))?.kind).toBe('pat');
    expect(await world.accounts.listTokens(ctx)).toMatchObject([
      { token_id: pat.token_id, name: 'Claude', display_prefix: pat.token.slice(0, 11) + '…' },
    ]);
    await world.accounts.revokeToken(ctx, pat.token_id);
    expect(await world.accounts.authenticate(pat.token)).toBeNull();
    expect((await refusal(world.accounts.revokeToken(ctx, pat.token_id))).code).toBe('NOT_FOUND');

    const second = await world.accounts.createToken(ctx, { name: 'Old', ttl_days: 1 });
    world.wait(DAY);
    expect(await world.accounts.authenticate(second.token)).toBeNull();
    await world.accounts.logout(ctx);
    for (const bad of [token, '', 'tw_eval_x', `tw_eval_${'A'.repeat(43)}`])
      expect(await world.accounts.authenticate(bad)).toBeNull();
  });

  it('keeps a session alive while it is used', async () => {
    const { token } = await signup();
    for (let day = 0; day < 10; day += 1) {
      world.wait(DAY);
      expect(await world.accounts.authenticate(token)).not.toBeNull();
    }
    world.wait(7 * DAY);
    expect(await world.accounts.authenticate(token)).toBeNull();
  });

  it('logs in with one error for every kind of failure', async () => {
    const { account } = await signup();
    const email = account.user.email!;
    const again = await world.accounts.login({
      email: email.toUpperCase(),
      password: 'correct horse battery',
    });
    expect(again.account.user.user_id).toBe(account.user.user_id);
    const wrong = await refusal(world.accounts.login({ email, password: 'nope' }));
    const unknown = await refusal(world.accounts.login({ email: 'a@b.co', password: 'nope' }));
    expect([wrong.code, wrong.message]).toEqual([unknown.code, unknown.message]);
    expect((await refusal(signup({ email }))).code).toBe('VALIDATION_ERROR');
    const [row] = await world.db.select().from(users).where(eq(users.email, email));
    expect(row?.passwordHash).toMatch(/^scrypt\$/);
  });
});

describe('profile and addresses', () => {
  it('can only be changed in the web app', async () => {
    const ctx = await world.newUser({ allergens: ['peanut'] });
    const address = { label: 'X', line1: 'Y', city: 'Pune', is_default: true };
    const [mine] = (await world.accounts.me(ctx)).addresses;
    for (const attempt of [
      () => world.accounts.updateProfile(ctx, { allergens: [] }),
      () => world.accounts.addAddress(ctx, address),
      () => world.accounts.updateAddress(ctx, mine!.address_id, { city: 'Pune' }),
      () => world.accounts.deleteAddress(ctx, mine!.address_id),
      () => world.accounts.createToken(ctx, { name: 'x', ttl_days: 90 }),
      () => world.accounts.listTokens(ctx),
    ])
      expect((await refusal(attempt())).code).toBe('FORBIDDEN');
    expect((await world.accounts.me(ctx)).profile.allergens).toEqual(['peanut']);
  });

  it('changes only what was sent', async () => {
    const ctx = await session({ default_budget_inr: 400 });
    const { updateProfile } = world.accounts;
    expect(await updateProfile(ctx, { allergens: ['cashew', 'kiwi'] })).toEqual({
      diet: 'veg',
      allergens: ['tree_nut'],
      custom_allergen_terms: ['kiwi'],
      default_budget_inr: 400,
    });
    expect(await updateProfile(ctx, { default_budget_inr: null, diet: 'jain' })).toEqual({
      diet: 'jain',
      allergens: ['tree_nut'],
      custom_allergen_terms: ['kiwi'],
      default_budget_inr: null,
    });
  });

  it('always has exactly one default address', async () => {
    const ctx = await session();
    const add = (label: string, is_default = false) =>
      world.accounts.addAddress(ctx, { label, line1: 'x', city: 'Pune', is_default });
    const defaults = async () =>
      (await world.accounts.me(ctx)).addresses.filter((a) => a.is_default).map((a) => a.label);
    const office = await add('Office');
    expect(await defaults()).toEqual(['Home']);
    await Promise.all([add('A', true), add('B', true), add('C', true)]);
    expect(await defaults()).toHaveLength(1);
    await world.accounts.updateAddress(ctx, office.address_id, { is_default: true });
    expect(await defaults()).toEqual(['Office']);
    await world.accounts.deleteAddress(ctx, office.address_id);
    expect(await defaults()).toHaveLength(1);
  });

  it('moves the pin when only the city changes', async () => {
    const ctx = await session();
    const [home] = (await world.accounts.me(ctx)).addresses;
    const edit = (patch: object) => world.accounts.updateAddress(ctx, home!.address_id, patch);
    expect(await edit({ lat: 12.9, lng: 77.6 })).toMatchObject({ lat: 12.9, lng: 77.6 });
    expect(await edit({ label: 'Mum' })).toMatchObject({ label: 'Mum', lat: 12.9, lng: 77.6 });
    expect(await edit({ city: 'Pune' })).toMatchObject({ city: 'Pune', lat: 18.5116 });
  });

  it("cannot reach another user's address", async () => {
    const [ctx, other] = [await session(), await session()];
    const [theirs] = (await world.accounts.me(other)).addresses;
    const id = theirs!.address_id;
    await world.add(ctx, 'D2707');
    for (const attempt of [
      () => world.accounts.updateAddress(ctx, id, { label: 'mine' }),
      () => world.accounts.deleteAddress(ctx, id),
      () => world.preview(ctx, { address_id: id }),
    ])
      expect((await refusal(attempt())).code).toBe('NOT_FOUND');
  });
});

it('deletes old test users with their orders, and keeps real people', async () => {
  const person = await session();
  await world.order(person);
  const old = await world.newUser();
  await world.order(old);
  await world.add(old, 'D2707');
  await world.preview(old);
  world.wait(8 * DAY);
  const recent = await world.newUser();
  await world.accounts.deleteOldData();

  const exists = async (ctx: AuthContext) =>
    (await world.db.$count(users, eq(users.id, ctx.userId))) === 1;
  expect([await exists(person), await exists(old), await exists(recent)]).toEqual([
    true,
    false,
    true,
  ]);
  expect(await world.db.$count(orders, eq(orders.userId, old.userId))).toBe(0);
  expect(await world.db.$count(addresses, eq(addresses.userId, old.userId))).toBe(0);
  expect(await world.countOrders(person)).toBe(1);
  expect((await world.orders.get(inBrowser(person))).status).toBe('DELIVERED');
});

it('counts requests in fixed windows', async () => {
  const rule = { limit: 2, windowSeconds: 60 };
  const hit = () => world.countRequest('test', rule);
  expect(await hit()).toMatchObject({ remaining: 1, first: true });
  expect(await hit()).toMatchObject({ remaining: 0, first: false });
  const refused = await refusal(hit());
  expect(refused.code).toBe('RATE_LIMITED');
  world.wait(Number(refused.details.retry_after_seconds));
  expect(await hit()).toMatchObject({ remaining: 1 });
});
