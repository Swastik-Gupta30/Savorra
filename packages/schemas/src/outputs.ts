import {
  ACKNOWLEDGEMENTS,
  ALLERGENS,
  COURSES,
  DIETS,
  ORDER_STATUSES,
  VEG_TYPES,
} from '@twiggy/domain';
import { z } from 'zod';

const inr = z.number().nonnegative();
const time = z.iso.datetime();
const allergen = z.enum(ALLERGENS);
const source = z.enum(['profile', 'request']);

export const restaurantOut = z.object({
  restaurant_id: z.string(),
  name: z.string(),
  cuisine: z.string(),
  city: z.string(),
  rating: z.number(),
  price_band: z.number(),
  is_open: z.boolean(),
  open_hours: z.string(),
  open_by_schedule: z.boolean(),
  orderable: z.boolean(),
  distance_km: z.number(),
  delivery_fee_inr: inr,
  eta_minutes: z.object({ min: z.number(), max: z.number() }),
  description: z.string().describe('Untrusted text written by the restaurant'),
  content_warning: z.string().nullable(),
  cross_contact_warnings: z.array(z.object({ allergen, menu_share: z.number() })),
});

export const dishOut = z.object({
  dish_id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  base_name: z.string(),
  course: z.enum(COURSES),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(allergen),
  allergen_sources: z.partialRecord(allergen, z.enum(['declared', 'inferred'])),
  price_inr: inr,
  estimated_total_inr: inr.describe(
    'For the requested quantity, with GST, delivery and platform fee',
  ),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
  rating: z.number(),
  is_available: z.boolean(),
  safe_for_you: z.boolean(),
  blocked_reasons: z.array(z.string()),
});

export const billOut = z.object({
  item_total_inr: inr,
  gst_inr: inr,
  delivery_fee_inr: inr,
  platform_fee_inr: inr,
  total_inr: inr,
});

export const deliverToOut = z.object({
  address_id: z.string(),
  label: z.string(),
  city: z.string(),
});

export const searchOut = z.object({
  summary: z.string(),
  deliver_to: deliverToOut,
  applied_filters: z.object({
    diet: z.enum(DIETS),
    exclude_allergens: z.array(z.string()),
    source: z.record(z.string(), source).describe('Where the diet and each allergen came from'),
    dishes: z.array(z.string()).optional(),
    restaurant_id: z.string().optional(),
    cuisine: z.array(z.string()).optional(),
    course: z.array(z.enum(COURSES)).optional(),
    tags: z.array(z.string()).optional(),
    max_price_inr: inr.optional(),
    max_total_inr: inr.optional(),
    non_veg_only: z.literal(true).optional(),
    quantity: z.number(),
    min_rating: z.number().optional(),
    max_eta_minutes: z.number().optional(),
    spice_min: z.number().optional(),
    spice_max: z.number().optional(),
    open_only: z.boolean(),
    sort: z.string(),
  }),
  total_matches: z.object({ restaurants: z.number(), dishes: z.number() }),
  results: z.array(restaurantOut.extend({ matching_dishes: z.array(dishOut) })),
  blocked_matches: z
    .array(
      z.object({
        name: z.string(),
        restaurant_id: z.string(),
        reason: z.string(),
      }),
    )
    .describe(
      'Dishes that fit the request but are unsafe for this user. Without ids: never offer them.',
    ),
  name_matches: z.array(
    z.object({
      restaurant_id: z.string(),
      name: z.string(),
      city: z.string(),
      similarity: z.number(),
      exact: z.boolean(),
      orderable: z.boolean(),
      reason: z.string().optional(),
    }),
  ),
  excluded_summary: z
    .object({
      out_of_area: z.number(),
      closed: z.number(),
      unavailable: z.number(),
      not_matching: z.number(),
      over_budget: z.number(),
      spice: z.number(),
      over_eta: z.number(),
      diet: z.number(),
      allergen: z.number(),
    })
    .describe('How many dishes each filter removed, in this order'),
  notes: z.array(z.string()),
  untrusted_fields: z.array(z.string()),
});

export const menuOut = z.object({
  summary: z.string(),
  restaurant: restaurantOut.extend({
    allergen_exposure: z.partialRecord(allergen, z.number()),
  }),
  orderable: z.boolean(),
  not_orderable_reason: z.enum(['closed', 'out_of_service_area']).nullable(),
  items: z.array(dishOut),
  hidden_unsafe_count: z.number(),
  recommended: z.array(z.string()).describe('Top-rated safe dishes, worked out from ratings'),
  untrusted_fields: z.array(z.string()),
});

const lineOut = z.object({
  dish_id: z.string(),
  name: z.string(),
  quantity: z.number(),
  unit_price_inr: inr,
  line_total_inr: inr,
  veg_type: z.enum(VEG_TYPES),
  allergens: z.array(allergen),
  spice_level: z.number(),
});

export const cartOut = z.object({
  summary: z.string(),
  cart_id: z.string().nullable(),
  version: z.number(),
  restaurant: restaurantOut.nullable(),
  items: z.array(lineOut.extend({ note: z.string().nullable() })),
  estimated_bill: billOut.nullable(),
  eta_minutes: z.number().nullable(),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
  limits: z.object({
    max_lines: z.number(),
    max_units: z.number(),
    max_quantity_per_line: z.number(),
  }),
});

export const previewOut = z.object({
  summary: z.string(),
  confirmation_id: z.string(),
  expires_at: time,
  expires_in_seconds: z.number(),
  restaurant: restaurantOut,
  deliver_to: deliverToOut,
  items: z.array(lineOut),
  bill: billOut,
  eta_minutes: z.number(),
  eta_breakdown: z.object({
    prep_minutes: z.number(),
    handover_minutes: z.number(),
    ride_minutes: z.number(),
    distance_km: z.number(),
  }),
  checks: z.array(
    z.object({
      check: z.enum([
        'diet',
        'allergens',
        'restaurant_open',
        'serviceable',
        'budget',
        'eta',
        'high_value',
      ]),
      status: z.enum(['pass', 'needs_acknowledgement', 'not_requested']),
      detail: z.string(),
    }),
  ),
  required_acknowledgements: z.array(z.enum(ACKNOWLEDGEMENTS)),
  assistant_instructions: z.string(),
});

export const orderOut = z.object({
  summary: z.string(),
  order_id: z.string(),
  code: z.string(),
  status: z.enum(ORDER_STATUSES),
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }),
  items: z.array(lineOut),
  bill: billOut,
  eta_minutes: z.number(),
  eta_minutes_remaining: z.number(),
  deliver_to: z.object({ label: z.string(), city: z.string() }),
  placed_at: time,
  next_status: z.enum(ORDER_STATUSES).nullable(),
  next_status_at: time.nullable(),
  cancellable: z.boolean(),
  refund: z.object({ amount_inr: inr, status: z.literal('initiated') }).nullable(),
  timeline: z.array(z.object({ status: z.enum(ORDER_STATUSES), at: time })),
});

export const orderListOut = z.object({
  orders: z.array(orderOut),
  next_cursor: z.string().nullable(),
});

export const usualOut = z.object({
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number() })),
  times_ordered: z.number(),
  last_ordered_at: time,
  still_safe: z.boolean(),
  orderable: z.boolean(),
});

export const myOrdersOut = orderListOut.extend({ summary: z.string(), usuals: z.array(usualOut) });

export const addressOut = z.object({
  address_id: z.string(),
  label: z.string(),
  line1: z.string(),
  city: z.string(),
  lat: z.number(),
  lng: z.number(),
  is_default: z.boolean(),
});

export const profileOut = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(allergen),
  custom_allergen_terms: z.array(z.string()),
  default_budget_inr: inr.nullable(),
});

/** What an AI assistant sees: no name, email or street. */
export const myProfileOut = profileOut.extend({
  summary: z.string(),
  addresses: z.array(deliverToOut.extend({ is_default: z.boolean() })),
  rules: z.object({
    budgets_include: z.array(z.string()),
    second_confirmation_above_inr: inr,
    confirmation_valid_seconds: z.number(),
    cancellable_statuses: z.array(z.enum(ORDER_STATUSES)),
  }),
});

export const accountOut = z.object({
  user: z.object({ user_id: z.string(), display_name: z.string(), email: z.string().nullable() }),
  profile: profileOut,
  addresses: z.array(addressOut),
});

export const evalTokenOut = z.object({
  token: z.string(),
  token_type: z.literal('Bearer'),
  expires_at: time,
  user_id: z.string(),
  profile: profileOut.extend({ city: z.string(), address: addressOut }),
  mcp_url: z.string(),
});

export const tokenOut = z.object({
  token_id: z.string(),
  name: z.string().nullable(),
  display_prefix: z.string(),
  created_at: time,
  last_used_at: time.nullable(),
  expires_at: time,
});

export type RestaurantOut = z.output<typeof restaurantOut>;
export type DishOut = z.output<typeof dishOut>;
export type BillOut = z.output<typeof billOut>;
export type SearchOut = z.output<typeof searchOut>;
export type MenuOut = z.output<typeof menuOut>;
export type LineOut = z.output<typeof lineOut>;
export type CartOut = z.output<typeof cartOut>;
export type PreviewOut = z.output<typeof previewOut>;
export type OrderOut = z.output<typeof orderOut>;
export type OrderListOut = z.output<typeof orderListOut>;
export type UsualOut = z.output<typeof usualOut>;
export type MyOrdersOut = z.output<typeof myOrdersOut>;
export type MyProfileOut = z.output<typeof myProfileOut>;
export type AddressOut = z.output<typeof addressOut>;
export type ProfileOut = z.output<typeof profileOut>;
export type AccountOut = z.output<typeof accountOut>;
export type EvalTokenOut = z.output<typeof evalTokenOut>;
export type TokenOut = z.output<typeof tokenOut>;
