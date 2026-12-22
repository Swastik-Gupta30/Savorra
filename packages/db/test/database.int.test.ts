import { count, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  carts,
  connect,
  datasetMeta,
  dishes,
  readDataset,
  restaurants,
  seedCatalog,
  userProfiles,
  users,
} from '../src/index';
import { createTestDatabase, type TestDatabase } from '../src/testing';

let test: TestDatabase;
beforeAll(async () => {
  test = await createTestDatabase();
  expect((await seedCatalog(test.db, await readDataset())).changed).toBe(true);
});
afterAll(() => test?.drop());

/** Runs a statement that must fail, and returns the name of the constraint that stopped it. */
async function blockedBy(statement: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await statement;
  } catch (error) {
    return ((error as Error).cause as { constraint?: string }).constraint;
  }
  throw new Error('Expected the database to reject this');
}

describe('seeded catalog', () => {
  it('holds every restaurant and dish', async () => {
    const [r] = await test.db.select({ n: count() }).from(restaurants);
    const [d] = await test.db.select({ n: count() }).from(dishes);
    expect([r?.n, d?.n]).toEqual([120, 3000]);
  });

  it('round-trips a dish', async () => {
    const [dish] = await test.db.select().from(dishes).where(eq(dishes.id, 'D2707'));
    expect(dish).toMatchObject({
      restaurantId: 'R109',
      pricePaise: 9200,
      rating: 4,
      effectiveAllergens: ['gluten'],
      isAvailable: true,
    });
  });

  it('does nothing the second time', async () => {
    expect((await seedCatalog(test.db, await readDataset())).changed).toBe(false);
  });

  it('refreshes dataset values on a new version, but keeps stock-outs', async () => {
    await test.db
      .update(dishes)
      .set({ pricePaise: 1, isAvailable: false })
      .where(eq(dishes.id, 'D0001'));
    await test.db.update(datasetMeta).set({ enrichmentVersion: 0 });
    expect((await seedCatalog(test.db, await readDataset())).changed).toBe(true);
    const [dish] = await test.db.select().from(dishes).where(eq(dishes.id, 'D0001'));
    expect(dish).toMatchObject({ pricePaise: 34300, isAvailable: false });
  });

  it('supports fuzzy name search', async () => {
    const rows = await test.db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(sql`${restaurants.name} % 'Dosa Juncton 7'`);
    expect(rows.map((r) => r.id)).toContain('R007');
  });
});

describe('rules the database enforces itself', () => {
  const newUser = async () => {
    const [user] = await test.db
      .insert(users)
      .values({ displayName: 'Test', isEval: true })
      .returning();
    return (user as typeof users.$inferSelect).id;
  };

  it('allows one active cart per user', async () => {
    const userId = await newUser();
    await test.db.insert(carts).values({ userId });
    expect(await blockedBy(test.db.insert(carts).values({ userId }))).toBe(
      'carts_one_active_per_user',
    );
  });

  it('requires credentials for real users', async () => {
    expect(await blockedBy(test.db.insert(users).values({ displayName: 'No login' }))).toBe(
      'users_have_credentials',
    );
  });

  it('rejects unknown allergens in a profile', async () => {
    const userId = await newUser();
    const profile = { userId, diet: 'veg', allergens: ['kryptonite' as 'soy'] } as const;
    expect(
      await blockedBy(
        test.db.insert(userProfiles).values({ ...profile, allergens: [...profile.allergens] }),
      ),
    ).toBe('user_profiles_known_allergens');
  });

  it('survives the server closing an idle connection', async () => {
    const [current] = (await test.db.execute(sql`SELECT current_database() AS name`)).rows;
    const admin = connect();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await admin.db.execute(
        sql`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${current?.name}`,
      );
      await vi.waitFor(() => expect(log).toHaveBeenCalled());
      expect((await test.db.execute(sql`SELECT 1 AS ok`)).rows).toEqual([{ ok: 1 }]);
    } finally {
      log.mockRestore();
      await admin.close();
    }
  });

  it('accepts any positive default budget', async () => {
    const add = async (defaultBudgetPaise: number) =>
      test.db
        .insert(userProfiles)
        .values({ userId: await newUser(), diet: 'veg', defaultBudgetPaise });
    await add(2_000);
    await add(6_000_000);
    expect(await blockedBy(add(0))).toBe('user_profiles_budget_positive');
  });

  it('never lets a dish hide a declared allergen', async () => {
    const hide = test.db
      .update(dishes)
      .set({ effectiveAllergens: [] })
      .where(eq(dishes.id, 'D2707'));
    expect(await blockedBy(hide)).toBe('dishes_effective_covers_all');
  });

  it('removes a user together with their data', async () => {
    const userId = await newUser();
    await test.db.insert(carts).values({ userId });
    await test.db.delete(users).where(eq(users.id, userId));
    expect(await test.db.select().from(carts).where(eq(carts.userId, userId))).toEqual([]);
  });
});
