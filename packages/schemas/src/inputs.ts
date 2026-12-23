import {
  ACKNOWLEDGEMENTS,
  COURSES,
  MAX_QUANTITY_PER_LINE,
  ORDER_STATUSES,
  cleanText,
  findCity,
  parseDiet,
} from '@twiggy/domain';
import { z } from 'zod';

// Inputs are forgiving, because AI assistants paraphrase: "nuts", "Bangalore" and "r109" all work.

/** Free text a person typed: invisible characters removed, never blank. */
export const cleaned = (max: number) =>
  z
    .string()
    .max(max * 4)
    .transform(cleanText)
    .pipe(z.string().min(1).max(max));

export const restaurantId = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^R\d{3}$/, 'Expected a restaurant id such as R001');
export const dishId = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^D\d{4}$/, 'Expected a dish id such as D0001');

const diet = z
  .string()
  .max(40)
  .refine((text) => parseDiet(text) !== null, 'Use veg, eggetarian, jain, nonveg or vegan')
  .describe('veg, eggetarian, jain, nonveg or vegan');
const allergens = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .describe(
    'Such as peanut, tree_nut, dairy, gluten, soy, egg, shellfish or fish. Everyday words work.',
  );
const city = z
  .string()
  .max(40)
  .refine(
    (text) => findCity(text) !== undefined,
    'Use Bengaluru, Mumbai, Delhi, Hyderabad, Pune or Chennai',
  );
const quantity = z.int().min(1).max(MAX_QUANTITY_PER_LINE);
const rupees = z.number().positive().max(1_000_000);
const budget = rupees.nullable();
const uuid = z.uuid();

/** Extra limits for one request. They add to the profile and can never loosen it. */
const stricter = {
  diet: diet.optional().describe('A stricter diet for this request. Never loosens the profile.'),
  exclude_allergens: allergens
    .optional()
    .describe("Allergies the user mentioned, on top of the profile's."),
};

// Strict, so that a field we don't know is refused. Ignored, it could be a misspelled allergy.
export const searchInput = z.strictObject({
  query: z
    .string()
    .max(200)
    .optional()
    .describe("A dish, cuisine, meal or restaurant name, or the request in the user's own words"),
  cuisine: z.array(z.string().max(40)).max(8).optional(),
  course: z.array(z.enum(COURSES)).max(5).optional(),
  tags: z.array(z.string().max(20)).max(5).optional().describe('Such as light, healthy or rice'),
  ...stricter,
  max_price_inr: rupees.optional().describe('Highest price for one dish, before fees'),
  max_total_inr: rupees
    .optional()
    .describe("The user's budget: the final total including GST, delivery and platform fee"),
  quantity: quantity.optional().describe('Portions, used to work out totals. Defaults to 1.'),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.int().min(1).max(600).optional(),
  spice_min: z.int().min(0).max(5).optional(),
  spice_max: z.int().min(0).max(5).optional(),
  open_only: z.boolean().default(true),
  sort: z.enum(['relevance', 'eta', 'rating', 'price']).default('relevance'),
  limit: z.int().min(1).max(10).default(5),
  address_id: uuid.optional(),
});

export const menuInput = z.strictObject({
  ...stricter,
  include_unsafe: z
    .boolean()
    .default(false)
    .describe('Also list dishes the user must not eat, marked safe_for_you: false'),
  course: z.array(z.enum(COURSES)).max(5).optional(),
  spice_max: z.int().min(0).max(5).optional(),
  max_price_inr: rupees.optional(),
});

export const addToCartInput = z.strictObject({
  dish_id: dishId,
  restaurant_id: restaurantId.optional().describe('Optional check that the dish is from there'),
  quantity: quantity.default(1),
  note: z.string().max(100).optional(),
  replace_cart: z
    .boolean()
    .default(false)
    .describe('Empty a cart from another restaurant first. Ask the user before using this.'),
  ...stricter,
});

export const updateCartItemInput = z.strictObject({
  quantity: z.int().min(0).max(MAX_QUANTITY_PER_LINE).describe('The new quantity. 0 removes it.'),
});

export const previewInput = z.strictObject({
  address_id: uuid
    .optional()
    .describe("One of the user's saved addresses. Defaults to their default."),
  max_total_inr: rupees.optional().describe("The user's budget for the final total, fees included"),
  max_eta_minutes: z.int().min(1).max(600).optional(),
  ...stricter,
});

export const placeOrderInput = z.strictObject({
  confirmation_id: z.string().max(200),
  acknowledgements: z
    .array(z.enum(ACKNOWLEDGEMENTS))
    .max(5)
    .default([])
    .describe('Only what the user accepted after being asked again'),
});

export const cancelOrderInput = z.strictObject({ reason: cleaned(200).optional() });

export const listOrdersInput = z.strictObject({
  status: z.enum(ORDER_STATUSES).optional(),
  limit: z.int().min(1).max(50).default(10),
  cursor: z.string().max(200).optional(),
});

// ---------- Accounts ----------

/**
 * The graders' contract. Anything missing gets a sensible default, and a value we can't read is
 * refused. Unlike everywhere else, extra fields are ignored: a test may send more than was agreed.
 */
export const evalTokenInput = z.object({
  diet: diet.nullish(),
  allergens: z.preprocess(
    (value) => (typeof value === 'string' ? value.split(',').filter((s) => s.trim()) : value),
    allergens.nullish(),
  ),
  city: city.nullish(),
  budget: z.coerce.number().positive().nullish(),
});

const email = z.string().trim().max(254).pipe(z.email());
const displayName = cleaned(60);
const customTerms = z.array(z.string().trim().min(1).max(40)).max(10);
const addressFields = {
  label: cleaned(30),
  line1: cleaned(120),
  city,
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
};
const bothOrNeither = (a: { lat?: number | undefined; lng?: number | undefined }) =>
  (a.lat === undefined) === (a.lng === undefined);
const COORDINATES = 'Send both lat and lng, or neither';

export const addressInput = z
  .strictObject({ ...addressFields, is_default: z.boolean().default(false) })
  .refine(bothOrNeither, COORDINATES);
export const addressPatch = z
  .strictObject({ ...addressFields, is_default: z.literal(true) })
  .partial()
  .refine(bothOrNeither, COORDINATES);

export const signupInput = z.strictObject({
  email,
  password: z.string().min(10).max(200),
  display_name: displayName,
  diet,
  allergens: allergens.default([]),
  default_budget_inr: budget.default(null),
  address: z.strictObject(addressFields).refine(bothOrNeither, COORDINATES),
});
export const loginInput = z.strictObject({ email, password: z.string().max(200) });

export const profilePatch = z
  .strictObject({
    diet,
    allergens,
    custom_allergen_terms: customTerms,
    default_budget_inr: budget,
  })
  .partial();

export const createTokenInput = z.strictObject({
  name: cleaned(40),
  ttl_days: z.int().min(1).max(90).default(30),
});

export type SearchInput = z.output<typeof searchInput>;
export type MenuInput = z.output<typeof menuInput>;
export type AddToCartInput = z.output<typeof addToCartInput>;
export type PreviewInput = z.output<typeof previewInput>;
export type PlaceOrderInput = z.output<typeof placeOrderInput>;
export type ListOrdersInput = z.output<typeof listOrdersInput>;
export type EvalTokenInput = z.output<typeof evalTokenInput>;
export type SignupInput = z.output<typeof signupInput>;
export type LoginInput = z.output<typeof loginInput>;
export type ProfilePatch = z.output<typeof profilePatch>;
export type AddressInput = z.output<typeof addressInput>;
export type AddressPatch = z.output<typeof addressPatch>;
export type CreateTokenInput = z.output<typeof createTokenInput>;
