import {
  addresses,
  authTokens,
  guardrailEvents,
  orderPreviews,
  rateLimits,
  toolCalls,
  userProfiles,
  users,
} from '@twiggy/db';
import {
  findCity,
  paiseToInr,
  parseAllergens,
  parseDiet,
  rupeesToPaise,
  uniqueAllergens,
  type Diet,
} from '@twiggy/domain';
import type {
  AccountOut,
  AddressInput,
  AddressOut,
  AddressPatch,
  CreateTokenInput,
  EvalTokenInput,
  EvalTokenOut,
  LoginInput,
  ProfileOut,
  ProfilePatch,
  SignupInput,
  TokenOut,
} from '@twiggy/schemas';
import { and, desc, eq, gt, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import {
  requireSession,
  type AuthContext,
  type Deps,
  type Owner,
  type Queryable,
  type TokenKind,
  type Tx,
} from './context';
import { loadProfile, type AddressRow, type Profile } from './data';
import { TwiggyError } from './errors';
import { hashPassword, isToken, newToken, sha256, verifyPassword } from './secrets';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const SESSION_DAYS = 7;
const AGENT_TOKEN_MINUTES = 15;
/** Fits the database column. Nobody's food budget is above ₹2 crore. */
const MAX_BUDGET_PAISE = 2_000_000_000;

const later = (from: Date, ms: number) => new Date(from.getTime() + ms);

const invalid = (path: string, message: string) =>
  new TwiggyError('VALIDATION_ERROR', message, { issues: [{ path, message }] });

function budgetPaise(inr: number | null | undefined): number | null {
  if (inr === null || inr === undefined) return null;
  return Math.min(Math.max(rupeesToPaise(inr), 1), MAX_BUDGET_PAISE);
}

/** Turns what people typed into enforceable restrictions. "Vegan" also avoids dairy and egg. */
function safetySettings(dietText: string, terms: readonly string[]) {
  const parsed = parseDiet(dietText);
  if (!parsed) throw invalid('diet', `Unknown diet: ${dietText}`);
  const { allergens, customTerms } = parseAllergens(terms);
  if (customTerms.length > 10) throw invalid('allergens', 'At most 10 allergens we do not know.');
  return {
    diet: parsed.diet satisfies Diet,
    allergens: uniqueAllergens(allergens, parsed.allergens),
    customAllergenTerms: customTerms,
  };
}

function cityOf(text: string) {
  const city = findCity(text);
  if (!city) throw invalid('city', `Unknown city: ${text}`);
  return city;
}

const profileView = (p: Profile): ProfileOut => ({
  diet: p.diet,
  allergens: p.allergens,
  custom_allergen_terms: p.customAllergenTerms,
  default_budget_inr: p.defaultBudgetPaise === null ? null : paiseToInr(p.defaultBudgetPaise),
});

const addressView = (a: AddressRow): AddressOut => ({
  address_id: a.id,
  label: a.label,
  line1: a.line1,
  city: a.city,
  lat: a.lat,
  lng: a.lng,
  is_default: a.isDefault,
});

/** Without coordinates, an address is placed at its city's centre. */
function addressValues(input: Pick<AddressInput, 'label' | 'line1' | 'city' | 'lat' | 'lng'>) {
  const city = cityOf(input.city);
  return {
    label: input.label,
    line1: input.line1,
    city: city.name,
    lat: input.lat ?? city.center.lat,
    lng: input.lng ?? city.center.lng,
  };
}

const inserted = <T>(rows: T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error('The database returned no row');
  return row;
};

export function accountService(deps: Deps) {
  const { db, now, config } = deps;

  async function mint(
    q: Queryable,
    userId: string,
    kind: TokenKind,
    lifetimeMs: number,
    name: string | null = null,
  ) {
    const { token, hash, displayPrefix } = newToken(kind);
    const at = now();
    const expiresAt = later(at, lifetimeMs);
    const rows = await q
      .insert(authTokens)
      .values({ userId, kind, tokenHash: hash, displayPrefix, name, expiresAt, createdAt: at })
      .returning();
    return { token, row: inserted(rows) };
  }

  const myAddresses = (q: Queryable, ctx: Owner) =>
    q
      .select()
      .from(addresses)
      .where(and(eq(addresses.userId, ctx.userId), isNull(addresses.deletedAt)))
      .orderBy(desc(addresses.isDefault), desc(addresses.createdAt));

  async function me(ctx: Owner): Promise<AccountOut> {
    const [[user], profile, saved] = await Promise.all([
      db.select().from(users).where(eq(users.id, ctx.userId)),
      loadProfile(db, ctx),
      myAddresses(db, ctx),
    ]);
    return {
      user: {
        user_id: ctx.userId,
        display_name: user?.displayName ?? '',
        email: user?.email ?? null,
      },
      profile: profileView(profile),
      addresses: saved.map(addressView),
    };
  }

  /** Runs address changes one at a time per user, so there is never more than one default. */
  const changingAddresses = <T>(ctx: AuthContext, change: (tx: Tx) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, ctx.userId))
        .for('no key update');
      return change(tx);
    });

  const clearDefault = (tx: Tx, ctx: AuthContext) =>
    tx
      .update(addresses)
      .set({ isDefault: false })
      .where(and(eq(addresses.userId, ctx.userId), eq(addresses.isDefault, true)));

  async function myAddress(q: Queryable, ctx: AuthContext, id: string): Promise<AddressRow> {
    const found = (await myAddresses(q, ctx)).find((a) => a.id === id);
    if (!found) throw new TwiggyError('NOT_FOUND', 'You have no such address.');
    return found;
  }

  return {
    async signup(input: SignupInput): Promise<{ token: string; account: AccountOut }> {
      const settings = safetySettings(input.diet, input.allergens);
      const address = addressValues(input.address);
      const passwordHash = await hashPassword(input.password);
      const { userId, token } = await db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({ email: input.email, passwordHash, displayName: input.display_name })
          .onConflictDoNothing({ target: users.email })
          .returning({ id: users.id });
        if (!user) throw invalid('email', 'This email is already registered. Log in instead.');
        await tx.insert(userProfiles).values({
          userId: user.id,
          ...settings,
          defaultBudgetPaise: budgetPaise(input.default_budget_inr),
        });
        await tx.insert(addresses).values({ ...address, userId: user.id, isDefault: true });
        const session = await mint(tx, user.id, 'session', SESSION_DAYS * DAY);
        return { userId: user.id, token: session.token };
      });
      return { token, account: await me({ userId }) };
    },

    async login({ email, password }: LoginInput): Promise<{ token: string; account: AccountOut }> {
      const [user] = await db.select().from(users).where(eq(users.email, email));
      const ok = await verifyPassword(password, user?.passwordHash ?? null);
      if (!user || !ok) throw new TwiggyError('UNAUTHENTICATED', 'Wrong email or password.');
      const { token } = await mint(db, user.id, 'session', SESSION_DAYS * DAY);
      return { token, account: await me({ userId: user.id }) };
    },

    /** Genie's key to /mcp for one turn. It can do what any assistant can, and no more. */
    async createAgentToken(ctx: AuthContext): Promise<{ token: string; revoke(): Promise<void> }> {
      requireSession(ctx);
      const { token, row } = await mint(db, ctx.userId, 'agent', AGENT_TOKEN_MINUTES * MINUTE);
      const revoke = async () => {
        await db.update(authTokens).set({ revokedAt: now() }).where(eq(authTokens.id, row.id));
      };
      return { token, revoke };
    },

    /** Finds out who a token belongs to. Null if it is unknown, expired or revoked. */
    async authenticate(token: string): Promise<AuthContext | null> {
      if (!isToken(token)) return null;
      const at = now();
      const [row] = await db
        .select()
        .from(authTokens)
        .where(
          and(
            eq(authTokens.tokenHash, sha256(token)),
            isNull(authTokens.revokedAt),
            gt(authTokens.expiresAt, at),
          ),
        );
      if (!row) return null;
      // At most one write a minute. Using a session keeps it alive.
      if (!row.lastUsedAt || at.getTime() - row.lastUsedAt.getTime() > MINUTE)
        await db
          .update(authTokens)
          .set({
            lastUsedAt: at,
            ...(row.kind === 'session' && { expiresAt: later(at, SESSION_DAYS * DAY) }),
          })
          .where(eq(authTokens.id, row.id));
      return { userId: row.userId, tokenId: row.id, kind: row.kind, scopes: row.scopes };
    },

    async logout(ctx: AuthContext): Promise<void> {
      requireSession(ctx);
      await db.update(authTokens).set({ revokedAt: now() }).where(eq(authTokens.id, ctx.tokenId));
    },

    me,

    async updateProfile(ctx: AuthContext, patch: ProfilePatch): Promise<ProfileOut> {
      requireSession(ctx);
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(userProfiles)
          .where(eq(userProfiles.userId, ctx.userId))
          .for('update');
        if (!current) throw new TwiggyError('NOT_FOUND', 'This user has no profile.');
        const settings = safetySettings(patch.diet ?? current.diet, [
          ...(patch.allergens ?? current.allergens),
          ...(patch.custom_allergen_terms ?? current.customAllergenTerms),
        ]);
        const rows = await tx
          .update(userProfiles)
          .set({
            ...settings,
            ...(patch.default_budget_inr !== undefined && {
              defaultBudgetPaise: budgetPaise(patch.default_budget_inr),
            }),
            updatedAt: now(),
          })
          .where(eq(userProfiles.userId, ctx.userId))
          .returning();
        return profileView(inserted(rows));
      });
    },

    async addAddress(ctx: AuthContext, input: AddressInput): Promise<AddressOut> {
      requireSession(ctx);
      const values = addressValues(input);
      return changingAddresses(ctx, async (tx) => {
        const isDefault = input.is_default || (await myAddresses(tx, ctx)).length === 0;
        if (isDefault) await clearDefault(tx, ctx);
        const rows = await tx
          .insert(addresses)
          .values({ ...values, userId: ctx.userId, isDefault, createdAt: now() })
          .returning();
        return addressView(inserted(rows));
      });
    },

    async updateAddress(ctx: AuthContext, id: string, patch: AddressPatch): Promise<AddressOut> {
      requireSession(ctx);
      return changingAddresses(ctx, async (tx) => {
        const current = await myAddress(tx, ctx, id);
        // A new city without coordinates moves the pin to that city's centre.
        const moved = patch.city !== undefined && cityOf(patch.city).name !== current.city;
        const pin = patch.lat === undefined && !moved ? { lat: current.lat, lng: current.lng } : {};
        const values = addressValues({
          ...current,
          ...pin,
          ...patch,
          ...(moved && patch.lat === undefined && { lat: undefined, lng: undefined }),
        });
        if (patch.is_default) await clearDefault(tx, ctx);
        const rows = await tx
          .update(addresses)
          .set({ ...values, isDefault: patch.is_default ?? current.isDefault })
          .where(and(eq(addresses.id, id), eq(addresses.userId, ctx.userId)))
          .returning();
        return addressView(inserted(rows));
      });
    },

    /** Soft delete: past orders and previews still point at the row. */
    async deleteAddress(ctx: AuthContext, id: string): Promise<void> {
      requireSession(ctx);
      await changingAddresses(ctx, async (tx) => {
        const { isDefault } = await myAddress(tx, ctx, id);
        await tx
          .update(addresses)
          .set({ deletedAt: now(), isDefault: false })
          .where(and(eq(addresses.id, id), eq(addresses.userId, ctx.userId)));
        const [next] = await myAddresses(tx, ctx);
        if (isDefault && next)
          await tx.update(addresses).set({ isDefault: true }).where(eq(addresses.id, next.id));
      });
    },

    async listTokens(ctx: AuthContext): Promise<TokenOut[]> {
      requireSession(ctx);
      const rows = await db
        .select()
        .from(authTokens)
        .where(
          and(
            eq(authTokens.userId, ctx.userId),
            eq(authTokens.kind, 'pat'),
            isNull(authTokens.revokedAt),
            gt(authTokens.expiresAt, now()),
          ),
        )
        .orderBy(desc(authTokens.createdAt));
      return rows.map(tokenView);
    },

    /** A personal access token, for connecting an AI assistant. Shown once. */
    async createToken(
      ctx: AuthContext,
      { name, ttl_days }: CreateTokenInput,
    ): Promise<TokenOut & { token: string }> {
      requireSession(ctx);
      const { token, row } = await mint(db, ctx.userId, 'pat', ttl_days * DAY, name);
      return { token, ...tokenView(row) };
    },

    async revokeToken(ctx: AuthContext, id: string): Promise<void> {
      requireSession(ctx);
      const rows = await db
        .update(authTokens)
        .set({ revokedAt: now() })
        .where(
          and(
            eq(authTokens.id, id),
            eq(authTokens.userId, ctx.userId),
            eq(authTokens.kind, 'pat'),
            isNull(authTokens.revokedAt),
          ),
        )
        .returning({ id: authTokens.id });
      if (rows.length === 0) throw new TwiggyError('NOT_FOUND', 'You have no such token.');
    },

    /** The graders' entry point: a brand-new user with this profile, and a token for them. */
    async createEvalUser(input: EvalTokenInput): Promise<Omit<EvalTokenOut, 'mcp_url'>> {
      const settings = safetySettings(input.diet ?? 'nonveg', input.allergens ?? []);
      const city = cityOf(input.city ?? 'Bengaluru');
      const at = now();
      return db.transaction(async (tx) => {
        const user = inserted(
          await tx
            .insert(users)
            .values({ displayName: 'Test user', isEval: true, createdAt: at })
            .returning({ id: users.id }),
        );
        const profile = inserted(
          await tx
            .insert(userProfiles)
            .values({ userId: user.id, ...settings, defaultBudgetPaise: budgetPaise(input.budget) })
            .returning(),
        );
        const address = inserted(
          await tx
            .insert(addresses)
            .values({
              ...addressValues({ label: 'City centre', line1: 'City centre', city: city.name }),
              userId: user.id,
              isDefault: true,
            })
            .returning(),
        );
        const { token, row } = await mint(tx, user.id, 'eval', config.evalTokenTtlDays * DAY);
        return {
          token,
          token_type: 'Bearer' as const,
          expires_at: row.expiresAt.toISOString(),
          user_id: user.id,
          profile: {
            ...profileView(profile),
            city: city.name,
            address: addressView(address),
          },
        };
      });
    },

    /** Deletes what the retention rules say we no longer keep (docs/DATABASE_DESIGN.md §6.4). */
    async deleteOldData(): Promise<void> {
      const ago = (days: number) => later(now(), -days * DAY);
      await db
        .delete(users)
        .where(and(eq(users.isEval, true), lt(users.createdAt, ago(config.evalTokenTtlDays))));
      await db
        .delete(orderPreviews)
        .where(and(ne(orderPreviews.status, 'consumed'), lt(orderPreviews.createdAt, ago(1))));
      await db
        .delete(authTokens)
        .where(
          and(
            inArray(authTokens.kind, ['agent', 'session']),
            or(lt(authTokens.expiresAt, ago(1)), lt(authTokens.revokedAt, ago(1))),
          ),
        );
      await db.delete(rateLimits).where(lt(rateLimits.windowStart, ago(2)));
      await db.delete(toolCalls).where(lt(toolCalls.at, ago(30)));
      await db.delete(guardrailEvents).where(lt(guardrailEvents.at, ago(30)));
    },
  };
}

const tokenView = (row: typeof authTokens.$inferSelect): TokenOut => ({
  token_id: row.id,
  name: row.name,
  display_prefix: row.displayPrefix,
  created_at: row.createdAt.toISOString(),
  last_used_at: row.lastUsedAt?.toISOString() ?? null,
  expires_at: row.expiresAt.toISOString(),
});
