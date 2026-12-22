import { addresses, dishes, restaurants, userProfiles } from '@twiggy/db';
import { roadKm } from '@twiggy/domain';
import { and, asc, eq, getTableColumns, inArray, isNull, type SQL } from 'drizzle-orm';
import type { Owner, Queryable } from './context';
import { TwiggyError } from './errors';

// The raw description can hold prompt injections, so it is never even loaded here.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { descriptionRaw, sourceSha256, ...restaurantColumns } = getTableColumns(restaurants);

export type RestaurantRow = Omit<
  typeof restaurants.$inferSelect,
  'descriptionRaw' | 'sourceSha256'
>;
export type DishRow = typeof dishes.$inferSelect;
export type AddressRow = typeof addresses.$inferSelect;
export type Profile = typeof userProfiles.$inferSelect;

/** A restaurant and its whole menu. */
export interface Place {
  restaurant: RestaurantRow;
  menu: DishRow[];
}

export async function loadPlaces(q: Queryable, where: SQL): Promise<Place[]> {
  const rows = await q
    .select(restaurantColumns)
    .from(restaurants)
    .where(where)
    .orderBy(asc(restaurants.id));
  if (rows.length === 0) return [];
  const menus = Map.groupBy(
    await q
      .select()
      .from(dishes)
      .where(
        inArray(
          dishes.restaurantId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(asc(dishes.id)),
    (d) => d.restaurantId,
  );
  return rows.map((restaurant) => ({ restaurant, menu: menus.get(restaurant.id) ?? [] }));
}

export async function loadPlace(q: Queryable, id: string): Promise<Place> {
  const [place] = await loadPlaces(q, eq(restaurants.id, id));
  if (!place) throw new TwiggyError('NOT_FOUND', `There is no restaurant ${id}.`);
  return place;
}

export async function loadDish(q: Queryable, id: string): Promise<DishRow> {
  const [dish] = await q.select().from(dishes).where(eq(dishes.id, id));
  if (!dish) throw new TwiggyError('NOT_FOUND', `There is no dish ${id}.`);
  return dish;
}

export async function loadProfile(q: Queryable, ctx: Owner): Promise<Profile> {
  const [profile] = await q.select().from(userProfiles).where(eq(userProfiles.userId, ctx.userId));
  if (!profile) throw new TwiggyError('NOT_FOUND', 'This user has no profile.');
  return profile;
}

/** The address to deliver to: the given one if it is the user's, or their default. */
export async function loadAddress(
  q: Queryable,
  ctx: Owner,
  addressId?: string,
): Promise<AddressRow> {
  const [address] = await q
    .select()
    .from(addresses)
    .where(
      and(
        eq(addresses.userId, ctx.userId),
        isNull(addresses.deletedAt),
        addressId === undefined ? eq(addresses.isDefault, true) : eq(addresses.id, addressId),
      ),
    );
  if (address) return address;
  throw addressId === undefined
    ? new TwiggyError('ADDRESS_REQUIRED', 'The user has no delivery address.')
    : new TwiggyError('NOT_FOUND', 'The user has no such address.');
}

export const distanceTo = (address: AddressRow, restaurant: RestaurantRow) =>
  roadKm(address, restaurant);
