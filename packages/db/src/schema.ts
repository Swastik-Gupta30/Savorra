import {
  ACKNOWLEDGEMENTS,
  ALLERGENS,
  COURSES,
  DIETS,
  MAX_QUANTITY_PER_LINE,
  ORDER_STATUSES,
  VARIANTS,
  VEG_TYPES,
  type Acknowledgement,
  type Allergen,
  type Variant,
} from '@twiggy/domain';
import { sql, type SQL } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at('created_at').notNull().defaultNow();
const updatedAt = () => at('updated_at').notNull().defaultNow();
const id = () => uuid('id').primaryKey().defaultRandom();
const textArray = <T extends string = string>(name: string) =>
  text(name).array().$type<T[]>().notNull();

// Constraint bodies need literal SQL. These only ever receive our own constants.
const literals = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
const within = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} <@ ARRAY[${literals(values)}]::text[]`;
const lengthBetween = (column: AnyPgColumn, min: number, max: number): SQL =>
  sql`char_length(${column}) BETWEEN ${sql.raw(String(min))} AND ${sql.raw(String(max))}`;

export const dietEnum = pgEnum('diet', DIETS);
export const vegTypeEnum = pgEnum('veg_type', VEG_TYPES);
export const courseEnum = pgEnum('course', COURSES);
export const tokenKind = pgEnum('token_kind', ['session', 'pat', 'eval', 'agent']);
export const cartStatus = pgEnum('cart_status', ['active', 'checked_out', 'abandoned']);
export const previewStatus = pgEnum('preview_status', [
  'active',
  'consumed',
  'superseded',
  'invalidated',
  'expired',
]);
export const orderStatus = pgEnum('order_status', ORDER_STATUSES);

// ---------- Reference data ----------

export const cities = pgTable('cities', {
  name: text('name').primaryKey(),
  aliases: textArray('aliases').default(sql`'{}'`),
  centerLat: doublePrecision('center_lat').notNull(),
  centerLng: doublePrecision('center_lng').notNull(),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
});

// ---------- Identity ----------

export const users = pgTable(
  'users',
  {
    id: id(),
    email: citext('email').unique(), // null for eval users
    passwordHash: text('password_hash'),
    displayName: text('display_name').notNull(),
    isEval: boolean('is_eval').notNull().default(false),
    isAdmin: boolean('is_admin').notNull().default(false),
    /** Groq quota pool. 'reserved' is for admin, demo and eval-harness users. */
    quotaClass: text('quota_class', { enum: ['public', 'reserved'] })
      .notNull()
      .default('public'),
    createdAt: createdAt(),
  },
  (t) => [
    check('users_display_name_length', lengthBetween(t.displayName, 1, 60)),
    check('users_quota_class', sql`${t.quotaClass} IN ('public', 'reserved')`),
    check(
      'users_have_credentials',
      sql`${t.isEval} OR (${t.email} IS NOT NULL AND ${t.passwordHash} IS NOT NULL)`,
    ),
  ],
);

const userId = () =>
  uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

export const userProfiles = pgTable(
  'user_profiles',
  {
    userId: userId().primaryKey(),
    diet: dietEnum('diet').notNull(),
    allergens: textArray<Allergen>('allergens').default(sql`'{}'`),
    /** Allergens we don't know, such as "mushroom". Matched against dish names. */
    customAllergenTerms: textArray('custom_allergen_terms').default(sql`'{}'`),
    defaultBudgetPaise: integer('default_budget_paise'),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('user_profiles_known_allergens', within(t.allergens, ALLERGENS)),
    check('user_profiles_custom_terms', sql`cardinality(${t.customAllergenTerms}) <= 10`),
    check('user_profiles_budget_positive', sql`${t.defaultBudgetPaise} > 0`),
  ],
);

export const addresses = pgTable(
  'addresses',
  {
    id: id(),
    userId: userId(),
    label: text('label').notNull(),
    line1: text('line1').notNull(),
    city: text('city')
      .notNull()
      .references(() => cities.name),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: createdAt(),
    deletedAt: at('deleted_at'),
  },
  (t) => [
    uniqueIndex('addresses_one_default')
      .on(t.userId)
      .where(sql`${t.isDefault} AND ${t.deletedAt} IS NULL`),
    check('addresses_label_length', lengthBetween(t.label, 1, 30)),
    check('addresses_line1_length', lengthBetween(t.line1, 1, 120)),
    check(
      'addresses_coordinates',
      sql`${t.lat} BETWEEN -90 AND 90 AND ${t.lng} BETWEEN -180 AND 180`,
    ),
  ],
);

export const authTokens = pgTable(
  'auth_tokens',
  {
    id: id(),
    userId: userId(),
    kind: tokenKind('kind').notNull(),
    tokenHash: bytea('token_hash').notNull().unique(), // sha256; the token itself is shown once
    displayPrefix: text('display_prefix').notNull(),
    name: text('name'),
    scopes: textArray('scopes').default(sql`'{catalog:read,cart:write,orders:write}'`),
    expiresAt: at('expires_at').notNull(),
    lastUsedAt: at('last_used_at'),
    revokedAt: at('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('auth_tokens_user').on(t.userId, t.kind),
    check('auth_tokens_name_length', sql`char_length(${t.name}) <= 40`),
  ],
);

// ---------- Catalog ----------

export const restaurants = pgTable(
  'restaurants',
  {
    id: text('id').primaryKey(), // dataset ids kept verbatim: the graders use them
    name: text('name').notNull(),
    city: text('city')
      .notNull()
      .references(() => cities.name),
    cuisine: text('cuisine').notNull(),
    /** Untrusted and kept for audit only. Never return it over MCP or send it to an LLM. */
    descriptionRaw: text('description_raw').notNull(),
    descriptionSafe: text('description_safe').notNull(),
    contentFlags: textArray('content_flags').default(sql`'{}'`),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    rating: numeric('rating', { precision: 2, scale: 1, mode: 'number' }).notNull(),
    openHours: text('open_hours').notNull(),
    opensAt: time('opens_at').notNull(),
    closesAt: time('closes_at').notNull(), // before opens_at means it closes after midnight
    isOpen: boolean('is_open').notNull(), // the hard ordering gate
    priceBand: smallint('price_band').notNull(),
    /** Share of the menu containing each allergen, for shared-kitchen warnings. */
    allergenExposure: jsonb('allergen_exposure')
      .$type<Partial<Record<Allergen, number>>>()
      .notNull()
      .default({}),
    sourceSha256: text('source_sha256').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('restaurants_city_open').on(t.city, t.isOpen),
    index('restaurants_name_trgm').using('gin', t.name.op('gin_trgm_ops')),
    check('restaurants_id_format', sql`${t.id} ~ '^R[0-9]{3}$'`),
    check('restaurants_rating', sql`${t.rating} BETWEEN 0 AND 5`),
    check('restaurants_price_band', sql`${t.priceBand} BETWEEN 1 AND 4`),
  ],
);

const restaurantId = () => text('restaurant_id').references(() => restaurants.id);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: restaurantId().notNull(),
    name: text('name').notNull(),
    baseName: text('base_name').notNull(),
    variant: text('variant').$type<Variant>(),
    vegType: vegTypeEnum('veg_type').notNull(),
    jainFriendly: boolean('jain_friendly').notNull(),
    spiceLevel: smallint('spice_level').notNull(),
    allergens: textArray<Allergen>('allergens'), // as declared by the dataset
    inferredAllergens: textArray<Allergen>('inferred_allergens').default(sql`'{}'`),
    effectiveAllergens: textArray<Allergen>('effective_allergens'), // what every check uses
    course: courseEnum('course').notNull(),
    tags: textArray('tags').default(sql`'{}'`),
    pricePaise: integer('price_paise').notNull(),
    prepMinutes: smallint('prep_minutes').notNull(),
    rating: numeric('rating', { precision: 2, scale: 1, mode: 'number' }).notNull(),
    isAvailable: boolean('is_available').notNull().default(true),
  },
  (t) => [
    index('dishes_restaurant').on(t.restaurantId),
    index('dishes_name_trgm').using('gin', t.name.op('gin_trgm_ops')),
    index('dishes_effective_allergen').using('gin', t.effectiveAllergens),
    check('dishes_id_format', sql`${t.id} ~ '^D[0-9]{4}$'`),
    check('dishes_variant', sql`${t.variant} IN (${literals(VARIANTS)})`),
    check('dishes_spice', sql`${t.spiceLevel} BETWEEN 0 AND 5`),
    check('dishes_price', sql`${t.pricePaise} > 0`),
    check('dishes_prep', sql`${t.prepMinutes} BETWEEN 1 AND 120`),
    check('dishes_rating', sql`${t.rating} BETWEEN 0 AND 5`),
    check('dishes_jain_is_veg', sql`NOT ${t.jainFriendly} OR ${t.vegType} = 'veg'`),
    check('dishes_known_allergens', within(t.effectiveAllergens, ALLERGENS)),
    check(
      'dishes_effective_covers_all',
      sql`(${t.allergens} || ${t.inferredAllergens}) <@ ${t.effectiveAllergens}`,
    ),
  ],
);

// ---------- Cart ----------

export const carts = pgTable(
  'carts',
  {
    id: id(),
    userId: userId(),
    restaurantId: restaurantId(), // null while empty; one restaurant per cart
    status: cartStatus('status').notNull().default('active'),
    /** Goes up on every change, so a confirmation can be tied to exactly what the user saw. */
    version: integer('version').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('carts_one_active_per_user')
      .on(t.userId)
      .where(sql`${t.status} = 'active'`),
  ],
);

const quantityInRange = (column: AnyPgColumn) =>
  sql`${column} BETWEEN 1 AND ${sql.raw(String(MAX_QUANTITY_PER_LINE))}`;

export const cartItems = pgTable(
  'cart_items',
  {
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    quantity: smallint('quantity').notNull(),
    note: text('note'),
    addedAt: at('added_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.cartId, t.dishId] }),
    check('cart_items_quantity', quantityInRange(t.quantity)),
    check('cart_items_note_length', sql`char_length(${t.note}) <= 100`),
  ],
);

// ---------- Checkout ----------

export const orderPreviews = pgTable(
  'order_previews',
  {
    id: id(),
    confirmationHash: bytea('confirmation_hash').notNull().unique(), // sha256; the id is never stored
    userId: userId(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    cartVersion: integer('cart_version').notNull(),
    addressId: uuid('address_id')
      .notNull()
      .references(() => addresses.id),
    restaurantId: restaurantId().notNull(),
    snapshot: jsonb('snapshot').notNull(),
    snapshotHash: bytea('snapshot_hash').notNull(),
    totalPaise: integer('total_paise').notNull(),
    requestConstraints: jsonb('request_constraints').notNull().default({}),
    requiredAcks: textArray<Acknowledgement>('required_acks').default(sql`'{}'`),
    status: previewStatus('status').notNull().default('active'),
    createdVia: tokenKind('created_via').notNull(),
    expiresAt: at('expires_at').notNull(),
    createdAt: createdAt(),
    consumedAt: at('consumed_at'),
  },
  (t) => [
    uniqueIndex('order_previews_one_active_per_cart')
      .on(t.cartId)
      .where(sql`${t.status} = 'active'`),
    check('order_previews_total', sql`${t.totalPaise} > 0`),
    check('order_previews_acks', within(t.requiredAcks, ACKNOWLEDGEMENTS)),
    check('order_previews_expiry', sql`${t.expiresAt} > ${t.createdAt}`),
    check(
      'order_previews_consumed_once',
      sql`(${t.status} = 'consumed') = (${t.consumedAt} IS NOT NULL)`,
    ),
  ],
);

// ---------- Orders ----------

export const orders = pgTable(
  'orders',
  {
    id: id(),
    code: text('code').notNull().unique(),
    userId: userId(),
    restaurantId: restaurantId().notNull(),
    /** Unique: one confirmation can never produce two orders, whatever the application does. */
    previewId: uuid('preview_id')
      .notNull()
      .unique()
      .references(() => orderPreviews.id),
    status: orderStatus('status').notNull().default('PLACED'),
    addressSnapshot: jsonb('address_snapshot').notNull(),
    itemTotalPaise: integer('item_total_paise').notNull(),
    gstPaise: integer('gst_paise').notNull(),
    deliveryFeePaise: integer('delivery_fee_paise').notNull(),
    platformFeePaise: integer('platform_fee_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    distanceKm: numeric('distance_km', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    etaMinutes: smallint('eta_minutes').notNull(),
    placedAt: at('placed_at').notNull().defaultNow(),
    nextTransitionAt: at('next_transition_at'),
    deliveredAt: at('delivered_at'),
    cancelledAt: at('cancelled_at'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    index('orders_user_recent').on(t.userId, t.placedAt.desc()),
    index('orders_due')
      .on(t.nextTransitionAt)
      .where(sql`${t.status} NOT IN ('DELIVERED', 'CANCELLED')`),
    check('orders_item_total', sql`${t.itemTotalPaise} > 0`),
    check(
      'orders_fees',
      sql`${t.gstPaise} >= 0 AND ${t.deliveryFeePaise} >= 0 AND ${t.platformFeePaise} >= 0`,
    ),
    check(
      'orders_bill_adds_up',
      sql`${t.totalPaise} = ${t.itemTotalPaise} + ${t.gstPaise} + ${t.deliveryFeePaise} + ${t.platformFeePaise}`,
    ),
    check('orders_eta', sql`${t.etaMinutes} > 0`),
    check('orders_cancel_reason_length', sql`char_length(${t.cancelReason}) <= 200`),
    check(
      'orders_finished_have_no_next_step',
      sql`(${t.status} IN ('DELIVERED', 'CANCELLED')) = (${t.nextTransitionAt} IS NULL)`,
    ),
  ],
);

/** Copies of the dishes as ordered, so history stays true when the catalog changes. */
export const orderItems = pgTable(
  'order_items',
  {
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    name: text('name').notNull(),
    vegType: vegTypeEnum('veg_type').notNull(),
    allergens: textArray<Allergen>('allergens'),
    spiceLevel: smallint('spice_level').notNull(),
    unitPricePaise: integer('unit_price_paise').notNull(),
    quantity: smallint('quantity').notNull(),
    lineTotalPaise: integer('line_total_paise').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.dishId] }),
    check('order_items_price', sql`${t.unitPricePaise} > 0`),
    check('order_items_quantity', quantityInRange(t.quantity)),
    check('order_items_line_total', sql`${t.lineTotalPaise} = ${t.unitPricePaise} * ${t.quantity}`),
  ],
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    fromStatus: orderStatus('from_status'),
    toStatus: orderStatus('to_status').notNull(),
    actor: text('actor', { enum: ['user', 'simulator', 'system'] }).notNull(),
    note: text('note'),
    at: at('at').notNull().defaultNow(),
  },
  (t) => [
    index('order_events_by_order').on(t.orderId, t.id),
    check('order_events_actor', sql`${t.actor} IN ('user', 'simulator', 'system')`),
  ],
);

// ---------- Genie conversations ----------

export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    userId: userId(),
    title: text('title'),
    state: jsonb('state').notNull().default({}),
    /** Goes up with every turn, so a turn that lost its claim can't overwrite a newer one. */
    stateVersion: integer('state_version').notNull().default(0),
    /** Set while a turn is running. It passes by itself if the server dies halfway. */
    busyUntil: at('busy_until'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('conversations_by_user').on(t.userId, t.updatedAt.desc())],
);

export const messages = pgTable(
  'messages',
  {
    id: id(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant', 'event'] }).notNull(),
    parts: jsonb('parts').notNull(),
    usage: jsonb('usage'), // one entry per LLM call; [] for template-only replies
    createdAt: createdAt(),
  },
  (t) => [
    index('messages_by_conversation').on(t.conversationId, t.createdAt),
    check('messages_role', sql`${t.role} IN ('user', 'assistant', 'event')`),
  ],
);

// ---------- Observability ----------

export const toolCalls = pgTable(
  'tool_calls',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    tokenId: uuid('token_id').references(() => authTokens.id, { onDelete: 'set null' }),
    clientKind: tokenKind('client_kind'),
    clientName: text('client_name'),
    interface: text('interface', { enum: ['mcp', 'rest'] }).notNull(),
    tool: text('tool').notNull(),
    args: jsonb('args').notNull(), // confirmation ids are redacted before they get here
    outcome: text('outcome').notNull(),
    latencyMs: integer('latency_ms').notNull(),
    at: at('at').notNull().defaultNow(),
  },
  (t) => [
    index('tool_calls_user_at').on(t.userId, t.at.desc()),
    check('tool_calls_interface', sql`${t.interface} IN ('mcp', 'rest')`),
  ],
);

export const guardrailEvents = pgTable(
  'guardrail_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    subject: text('subject'),
    details: jsonb('details').notNull().default({}),
    at: at('at').notNull().defaultNow(),
  },
  (t) => [index('guardrail_events_user_at').on(t.userId, t.at.desc())],
);

/** Request counters. They live here because serverless instances don't share memory. */
export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: at('window_start').notNull(),
    count: integer('count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

/** What Groq last said about each model's quota. Null means it hasn't said yet. */
export const llmQuota = pgTable('llm_quota', {
  model: text('model').primaryKey(),
  requestsLeft: integer('requests_left'),
  tokensLeft: integer('tokens_left'),
  blockedUntil: at('blocked_until'),
  updatedAt: updatedAt(),
});

export const datasetMeta = pgTable('dataset_meta', {
  dataset: text('dataset').primaryKey(),
  restaurantsSha256: text('restaurants_sha256').notNull(),
  dishesSha256: text('dishes_sha256').notNull(),
  enrichmentVersion: integer('enrichment_version').notNull(),
  seededAt: at('seeded_at').notNull().defaultNow(),
});
