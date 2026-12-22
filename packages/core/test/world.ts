import { dishes, orders, readDataset, restaurants, seedCatalog } from '@twiggy/db';
import { createTestDatabase } from '@twiggy/db/testing';
import { addToCartInput, evalTokenInput, previewInput } from '@twiggy/schemas';
import { eq } from 'drizzle-orm';
import { TwiggyError, createServices, type AuthContext } from '../src/index';

/** A seeded database of its own, with a clock the test controls. */
export async function createWorld() {
  const { db, drop } = await createTestDatabase();
  await seedCatalog(db, await readDataset());
  let time = Date.parse('2026-12-23T08:00:00Z');
  const now = () => new Date(time);
  const config = {
    timeScale: 20,
    enforceSchedule: false,
    confirmationTtlSeconds: 300,
    evalTokenTtlDays: 7,
  };
  const services = createServices({ db, now, config });
  const { accounts, cart, checkout } = services;

  return {
    db,
    drop,
    now,
    ...services,
    wait: (seconds: number) => {
      time += seconds * 1000;
    },

    async newUser(profile: object = {}): Promise<AuthContext> {
      const { token } = await accounts.createEvalUser(evalTokenInput.parse(profile));
      return (await accounts.authenticate(token)) as AuthContext;
    },

    add: (ctx: AuthContext, dish_id: string, more: object = {}) =>
      cart.add(ctx, addToCartInput.parse({ dish_id, ...more })),
    preview: (ctx: AuthContext, more: object = {}) =>
      checkout.preview(ctx, previewInput.parse(more)),
    place: (ctx: AuthContext, confirmation_id: string, acknowledgements: string[] = []) =>
      checkout.place(ctx, { confirmation_id, acknowledgements: acknowledgements as [] }),
    async order(ctx: AuthContext, dishId = 'D2707') {
      await this.add(ctx, dishId);
      return this.place(ctx, (await this.preview(ctx)).confirmation_id);
    },

    countOrders: (ctx: AuthContext) => db.$count(orders, eq(orders.userId, ctx.userId)),
    changeDish: (id: string, change: Partial<typeof dishes.$inferInsert>) =>
      db.update(dishes).set(change).where(eq(dishes.id, id)),
    setOpen: (id: string, isOpen: boolean) =>
      db.update(restaurants).set({ isOpen }).where(eq(restaurants.id, id)),
  };
}
export type World = Awaited<ReturnType<typeof createWorld>>;

/** The same user in the web app, where the profile can be changed. */
export const inBrowser = (ctx: AuthContext): AuthContext => ({ ...ctx, kind: 'session' });

/** Runs something that must be refused, and returns the refusal. */
export async function refusal(action: Promise<unknown>): Promise<TwiggyError> {
  try {
    await action;
  } catch (error) {
    if (error instanceof TwiggyError) return error;
    throw error;
  }
  throw new Error('Expected this to be refused');
}
