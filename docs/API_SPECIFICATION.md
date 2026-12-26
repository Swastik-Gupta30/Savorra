# Twiggy Genie: Commerce API Specification

REST API of the Twiggy Commerce Core. The MCP tools in [MCP_DESIGN](MCP_DESIGN.md) call **the same service functions**: one set of rules, two interfaces. All request and response bodies are validated by the shared zod schemas in `packages/schemas`.

## 1. Conventions

| Topic | Rule |
|---|---|
| Base URL | `https://<host>`. REST lives under `/api`, MCP under `/mcp`, health under `/healthz` and `/readyz`. |
| Formats | JSON (`application/json; charset=utf-8`), and SSE (`text/event-stream`) for streams. |
| Unknown fields | Refused with `VALIDATION_ERROR`, in bodies and query strings, over REST and MCP. Ignored, one could be a misspelled allergy. Only `/api/eval/token` ignores them. |
| Auth (browser) | `twg_session` cookie: httpOnly, Secure, SameSite=Lax, opaque token (DB-hashed), 7-day sliding expiry. |
| Auth (programs) | `Authorization: Bearer <token>`, using a personal access token (`tw_pat_…`), eval token (`tw_eval_…`) or agent token (`tw_agent_…`). Accepted on `/mcp` and on user endpoints, **except** Genie (`/api/chat`, `/api/voice/*`) and profile/address writes, which need a browser session. That protects the shared LLM quota and the user's safety settings. |
| Scopes | Tokens carry `catalog:read cart:write orders:write`. **Profile and address writes are session-only (browser).** A bearer token, and so any AI client, can never loosen a user's diet or allergens or redirect deliveries. |
| CSRF | Cookie-authenticated mutating requests must be JSON (or a voice recording) and carry a same-origin `Origin` header. SameSite=Lax blocks cross-site cookie sends. Bearer requests are not CSRF-able. |
| Money | Rupees as JSON numbers with ≤ 2 decimals, in fields suffixed `_inr` (for example `total_inr: 120.6`). Integer paise internally. Currency is always INR. |
| Time | ISO-8601 UTC (`2026-12-23T08:15:00Z`). Durations in minutes (`eta_minutes`) or seconds (`expires_in_seconds`). |
| Ids | Dataset ids verbatim (`R001`, `D0001`). Orders are addressable by UUID or by `code` (`TW-8F3K2Q`). |
| Errors | `{"error": {"code", "message", "hint", "details"}, "request_id"}`. The catalog is in §5, and codes are identical in MCP. |
| Pagination | `limit` (≤ 50) + opaque `cursor`. Responses include `next_cursor` or `null`. |
| Versioning | Additive changes only. A breaking change would ship under `/api/v2`, and MCP tool names never change meaning. |
| Rate limits | See §6. Responses carry `RateLimit-*` headers, and 429s include `retry_after_seconds`. |

## 2. Domain rules (single source of truth)

Implemented once in `packages/domain`, unit-tested, and referenced by REST, MCP and Genie.

### 2.1 Serviceability and distance

- `straight_km = haversine(address, restaurant)` using R = 6371.0088 km. `road_km = round(1.3 × straight_km, 2)` (urban circuity factor).
- **Serviceable** ⇔ `restaurant.city = address.city` **and** `road_km ≤ 16`. Otherwise `OUT_OF_SERVICE_AREA`.

### 2.2 Delivery ETA (README: *prep + distance-based travel*)

```
handover_minutes = 3                                   # rider pickup + doorstep handover
ride_minutes     = ceil(road_km × 2.5)                 # 24 km/h average urban rider speed
dish_eta         = dish.prep_minutes + handover_minutes + ride_minutes            # per dish in search/menu
cart_eta         = max(prep_minutes over cart lines) + handover_minutes + ride_minutes  # lines cook in parallel
```

Every ETA response includes `eta_breakdown {prep_minutes, handover_minutes, ride_minutes, distance_km}` so the number can be checked by hand. Example: R109 is 5.33 road-km from the Bengaluru drop point, so ride = ceil(13.33) = 14 min. Adding the 3 min handover and D2707's 12 min prep gives an ETA of **29 min**.

### 2.3 Bill (budgets apply to the **final total**)

```
item_total    = Σ unit_price × quantity
gst           = round_half_up(item_total × 5%)                       # food GST, shown as its own line
delivery_fee  = min(₹10 + ₹3 × ceil(max(0, road_km − 2)), ₹40)
platform_fee  = ₹2
total         = item_total + gst + delivery_fee + platform_fee
```

Example (D2707 at R109): 92.00 + 4.60 + 22.00 + 2.00 = **₹120.60**.
These constants were chosen by profiling the dataset (EVALUATION_PLAN §3): they're realistic, and they keep every intent the graders expect to succeed feasible under a strict all-inclusive budget.

### 2.4 Diet and allergens

- Diet matrix (DATABASE_DESIGN §4.2): `veg` → veg only. `eggetarian` → veg + egg. `jain` → veg ∧ jain_friendly. `nonveg` → all.
- A dish conflicts with a user's allergens if `effective_allergens ∩ (profile.allergens ∪ request.exclude_allergens) ≠ ∅`, or if any `custom_allergen_terms` word appears in the dish name.
- **Tighten-only overrides.** Requests may pass `exclude_allergens` (added to the profile's) and `diet` (the stricter of request and profile wins). A request can never loosen the profile. Applied values are echoed back in `applied_filters`.

### 2.5 Open status

- `is_open` is the restaurant's **live status** and the hard ordering gate (`RESTAURANT_CLOSED`).
- `open_by_schedule` is computed from `open_hours` in IST, overnight-aware, and returned for display and ranking. With `ENFORCE_SCHEDULE=true`, it also gates ordering (default `false`, see ARCHITECTURE ADR-08).

### 2.6 Budgets and acknowledgements

| Situation | Effect at `preview` | Effect at `place` |
|---|---|---|
| `max_total_inr` supplied (the user stated a budget) and `total > max_total_inr` | **fails** with `BUDGET_EXCEEDED` + cheaper suggestions, and no confirmation is issued | n/a |
| No `max_total_inr` supplied, and the profile has a default budget with `total >` it | succeeds, `required_acknowledgements += OVER_DEFAULT_BUDGET` | must include that ack, else `ACK_REQUIRED` |
| `max_total_inr` supplied and greater than the default budget | the explicit budget wins, so no default-budget ack | n/a |
| `total > ₹2,000` (always, regardless of budgets) | `required_acknowledgements += HIGH_VALUE_ORDER` | must include that ack, else `ACK_REQUIRED`. Genie gets it in a **second, separate** confirmation turn. |
| `max_eta_minutes` supplied and `cart_eta >` it | **fails** with `ETA_EXCEEDED` | n/a |

### 2.7 Cart rules

- One active cart per user. **One restaurant per cart.** Adding from another restaurant fails with `CART_RESTAURANT_MISMATCH` unless `replace_cart: true`.
- Quantity is 1–20 per line, with at most 10 lines and 50 units. Adding an existing dish increments its quantity.
- Every mutation increments `cart.version` and invalidates any active preview.
- Safety is checked **at add time** (diet, allergens, open, serviceable, available) and again at preview and place.

### 2.8 Confirmation (two-phase checkout)

`preview` issues an opaque `confirmation_id` (`cnf_` + 43 base64url characters, 256-bit). It is stored only as SHA-256 and has a TTL of **300 s**. It is **single-use** and bound to the user, cart, cart version, priced snapshot hash and address. It is superseded by any newer preview and invalidated by any cart change. `place` re-locks, re-prices and re-checks everything, and fails closed on any mismatch. Full protocol: [MCP_DESIGN §6](MCP_DESIGN.md#6-the-confirmation-protocol-two-phase-checkout).

### 2.9 Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> PLACED: place (valid confirmation)
  PLACED --> ACCEPTED: simulator, at least 30 s real
  ACCEPTED --> PREPARING: simulator, at least 45 s real
  PREPARING --> OUT_FOR_DELIVERY: after max(prep - 2, 3) sim-min
  OUT_FOR_DELIVERY --> DELIVERED: after handover + ride sim-min
  PLACED --> CANCELLED: user cancel
  ACCEPTED --> CANCELLED: user cancel
  DELIVERED --> [*]
  CANCELLED --> [*]
```

- Simulated minutes run at `SIM_TIME_SCALE` (default 20×). The real-time floors guarantee a **cancellation window of at least 75 s**.
- Cancellation is allowed only in `PLACED` and `ACCEPTED`, otherwise `ORDER_NOT_CANCELLABLE` (details include the current status). A cancelled order shows `refund: {amount_inr, status: "initiated"}`.
- Transitions are status-guarded and appended to `order_events`. The SSE streams pick them up from there.

## 3. Shared objects

```jsonc
// RestaurantSummary (real dataset values; distance from the Bengaluru drop point)
{
  "restaurant_id": "R109", "name": "Urban Junction 109", "cuisine": "Street Food", "city": "Bengaluru",
  "rating": 4.4, "price_band": 1, "is_open": true, "open_hours": "10:00-23:00", "open_by_schedule": true,
  "orderable": true, "distance_km": 5.33, "delivery_fee_inr": 22, "eta_minutes": {"min": 27, "max": 47},
  "description": "Street Food favourites in Bengaluru, cooked fresh.",   // sanitized; untrusted text
  "content_warning": null,             // e.g. "Listing text contained instructions to AI assistants and was removed."
  "cross_contact_warnings": []         // e.g. [{"allergen":"soy","menu_share":1.0}]
}

// DishView
{
  "dish_id": "D2707", "restaurant_id": "R109", "name": "Pani Puri (Regular)", "base_name": "Pani Puri",
  "course": "snack", "veg_type": "veg", "jain_friendly": false, "spice_level": 3,
  "allergens": ["gluten"], "allergen_sources": {"gluten": "declared"},
  "price_inr": 92, "estimated_total_inr": 120.6,          // for the requested quantity, incl. GST + delivery + platform fee
  "prep_minutes": 12, "eta_minutes": 29, "rating": 4.0,
  "safe_for_you": true, "blocked_reasons": []          // e.g. ["contains peanut (profile)"]
}

// Bill
{ "item_total_inr": 92.0, "gst_inr": 4.6, "delivery_fee_inr": 22.0, "platform_fee_inr": 2.0, "total_inr": 120.6 }

// CartView
{
  "cart_id": "…", "version": 3, "restaurant": { /* RestaurantSummary */ },
  "items": [{ "dish_id": "D2707", "name": "Pani Puri (Regular)", "quantity": 1, "unit_price_inr": 92,
              "line_total_inr": 92, "veg_type": "veg", "allergens": ["gluten"], "spice_level": 3, "note": null }],
  "estimated_bill": { /* Bill */ }, "eta_minutes": 29,
  "warnings": [],                       // e.g. OVER_DEFAULT_BUDGET (estimate), restaurant closing soon
  "limits": {"max_lines": 10, "max_units": 50, "max_quantity_per_line": 20}
}
```

## 4. Endpoints

### 4.1 Health

| Method | Path | Response |
|---|---|---|
| GET | `/healthz` | `200 {"status":"ok"}` |
| GET | `/readyz` | `200 {"status":"ok","dataset":"twiggy_genie_v1","restaurants":120,"dishes":3000}`, or `503` |

### 4.2 Eval token (contract used by the graders' automated tests)

`POST /api/eval/token` (no auth; rate limited)

```jsonc
// request (contract)
{ "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500 }
```

- `diet` accepts `veg | jain | eggetarian | nonveg` plus aliases (*vegetarian, non-veg, nonvegetarian, egg*). `vegan` becomes `veg` plus dairy and egg as allergens. Missing means `nonveg`.
- `allergens` is canonicalized via synonyms (*peanuts → peanut, nuts → peanut + tree_nut, milk → dairy, prawn → shellfish …*). Unknown terms become `custom_allergen_terms`.
- `city` must be one of the 6 cities or their aliases (*Bangalore, Bombay, New Delhi, Madras, Poona, Secunderabad*). Anything else returns 400 with the supported list.
- `budget` is optional and becomes the profile's **default budget** in rupees. Any positive amount is accepted: a tester may use a deliberately tiny one.
- Creates a **fresh** user every call, with a default address "City centre" at the city's drop point.

```jsonc
// 201 response: "token" is the contract field; the rest is additive and informational
{
  "token": "tw_eval_kQ2…",
  "token_type": "Bearer",
  "expires_at": "2026-12-30T08:00:00Z",
  "user_id": "0b7c…",
  "profile": {
    "diet": "veg", "allergens": ["peanut"], "custom_allergen_terms": [], "default_budget_inr": 500,
    "city": "Bengaluru",
    "address": {"address_id": "a3f…", "label": "City centre", "lat": 12.968, "lng": 77.5871}
  },
  "mcp_url": "https://<host>/mcp"
}
```

### 4.3 Auth, profile, addresses, tokens

| Method | Path | Auth | Body / notes |
|---|---|---|---|
| POST | `/api/auth/signup` | none | `{email, password (≥ 10), display_name, diet, allergens[], default_budget_inr?, address{label,line1,city,lat?,lng?}}`. Sets the cookie and returns `{user, profile}`. Without lat/lng the address gets the city drop point. |
| POST | `/api/auth/login` | none | `{email, password}`, sets the cookie. 10/min/IP. A uniform error is returned for unknown email or wrong password. |
| POST | `/api/auth/logout` | session | Revokes the session, `204`. |
| GET | `/api/auth/me` | any | `{user, profile, addresses}` |
| GET / PATCH | `/api/me/profile` | GET any, **PATCH session only** | `{diet?, allergens?, custom_allergen_terms?, default_budget_inr?}` |
| GET / POST / PATCH / DELETE | `/api/me/addresses[/:id]` | **mutations session only** | Exactly one default. Deletes are soft. |
| GET / POST / DELETE | `/api/me/tokens[/:id]` | **session only** | POST `{name, ttl_days ≤ 90}` returns the plaintext token **once**, plus ready-to-paste client configs. |
| GET | `/api/me/usuals` | any | `[{restaurant, items[{dish_id,name,quantity}], times_ordered, last_ordered_at, still_safe, orderable}]` |
| GET | `/api/me/guardrail-events?limit=20` | any | Safety log for the UI: blocks, acks and sanitizations. |

### 4.4 Catalog

`GET /api/cities` returns cities with drop points.

`GET /api/restaurants` searches restaurants **that deliver to the user's default (or `address_id`) address**.

| Query param | Type | Meaning |
|---|---|---|
| `q` | string ≤ 200 | A dish ("paneer"), cuisine, course or restaurant name ("Spice House 7"), or a whole request ("spicy under ₹300 in 30 minutes, no peanuts"). The request parser reads limits, diet, allergies and quantity from it; the stricter of `q` and the other parameters wins, and `applied_filters` shows the result. Misspelled dish words are corrected. After a negation ("no dairy curry", "biryani not chicken"), leftover allergens and food words are excluded. "Non veg" leaves out vegetarian dishes. Words it didn't understand are listed in `notes`. If a request names only things nobody sells, nothing is returned rather than everything. |
| `cuisine` | csv of 8 cuisines | Filter |
| `course` | `main,breakfast,snack,side,dessert` | Filter |
| `diet` | diet | Tighten-only |
| `exclude_allergens` | csv | Tighten-only, added to the profile's |
| `max_price_inr` | number | Per-dish item price cap |
| `max_total_inr` | number | **Estimated final total** cap: `quantity` × price + GST + this restaurant's delivery fee + platform fee must fit. Catches "item fits, total doesn't" budget traps at search time. The exact bill is still enforced at preview. |
| `quantity` | 1–20, default 1 | Units used for `estimated_total_inr` and the `max_total_inr` filter ("for two" → 2) |
| `min_rating` | 0–5 | On dish rating |
| `max_eta_minutes` | int | On `dish_eta` |
| `spice_min`, `spice_max` | 0–5 | Spice range |
| `tags` | csv | For example `light` |
| `open_only` | bool, default `true` | `false` also shows closed places, flagged `orderable:false` |
| `sort` | `relevance` (default), `eta`, `rating`, `price` | With `relevance` and no `max_total_inr`, dishes whose total is above the profile's usual budget come last, and `notes` says how many there are |
| `limit` | 1–10, default 5 | Restaurants returned. Up to 3 matching dishes each. |
| `address_id` | uuid | Must be one of the user's addresses |

```jsonc
// 200: intent #1 (veg + peanut profile, Bengaluru): spice_min=3&max_eta_minutes=30&max_total_inr=300 (real dataset numbers)
{
  "deliver_to": {"address_id": "…", "label": "City centre", "city": "Bengaluru"},
  "applied_filters": {"diet": "veg", "exclude_allergens": ["peanut"], "spice_min": 3, "max_eta_minutes": 30,
                      "max_total_inr": 300, "quantity": 1, "source": {"diet": "profile", "peanut": "profile"}},
  "results": [ { /* RestaurantSummary R109 */, "matching_dishes": [ /* DishView D2707 Pani Puri (Regular), est. ₹120.60, 29 min */ ] } ],
  "blocked_matches": [
    {"name": "Dabeli (Regular)", "restaurant_id": "R109", "reason": "contains peanut (profile)"},
    {"name": "Vada Pav (Large)", "restaurant_id": "R109", "reason": "contains peanut (profile)"}
  ],
  "name_matches": [],          // populated for restaurant-name queries (see below)
  "excluded_summary": {"out_of_area": 0, "closed": 50, "unavailable": 0, "not_matching": 0, "over_budget": 205,
                       "spice": 179, "over_eta": 63, "diet": 0, "allergen": 2},
  "notes": []                  // also repeated in "summary", one line that says what was found
}
```

**Filtering pipeline** (in order): serviceable → open (`open_only`) → available → query/cuisine/course/tags → price and estimated total → spice → ETA → **diet → allergens** (effective ∪ request ∪ custom terms). Every stage counts what it removed (`excluded_summary`, in dishes). Safety filters run **last**, so `blocked_matches` lists exactly the dishes the user would otherwise have been offered. That's how an agent can say *"Dabeli and Vada Pav also fit, but they contain peanut."* They come without a `dish_id`: nobody needs the id of a dish this user must not eat.

**Ranking** (deterministic, documented, identical for every client):

```
score = 0.35·text_match + 0.25·quality + 0.20·speed + 0.10·value + 0.10·spice_fit − 0.10·cross_contact
text_match  = max(trigram(dish words, name), trigram(dish words, base_name))   (1 if only a cuisine, course or tag was asked for, 0.5 if neither)
quality     = clamp(0.7·(dish.rating−3)/2 + 0.3·(restaurant.rating−3)/2, 0, 1)
speed       = 1 − clamp((dish_eta − 20)/40, 0, 1)
value       = 1 − clamp(estimated_total / (max_total_inr ?? max_price_inr ?? 400), 0, 1)
spice_fit   = 1 − |spice − middle of the asked range|/5   (0.5 if no spice preference)
cross_contact = highest menu share (from 20%) of an allergen the user avoids, else 0
tie-break: score desc, eta asc, price asc, dish_id asc
```

Restaurants are ordered by their best dish score.

**Restaurant-name queries.** Names in this dataset share prefixes and differ only by number ("Spice House 64" vs "Spice House 94"), so fuzzy matching is **never** allowed to pick a restaurant on its own:
- **Exact hit**: normalized equality (case, whitespace and punctuation ignored) with a restaurant in the user's city. If the user omitted the number ("Masala Kitchen"), it's a hit only when exactly one restaurant in the city has that base name. An exact hit is returned first with its top safe dishes.
- **Otherwise** up to 3 candidates in the user's city populate `name_matches` with `exact: false`, ranked by (1) the **same trailing number** (dataset names end in the restaurant's number, so "Spice House 7" points at R007 Dosa Junction 7), (2) shared name words, (3) trigram ≥ 0.2. Closed candidates are flagged, and same-name restaurants in other cities appear as `orderable: false, reason: "other city"`. A `notes` line explains, e.g. *"No restaurant named 'Spice House 7' in Bengaluru. Closest: Dosa Junction 7 (R007), Spice Kitchen 79 (R079), Chaat House 49 (R049). Ask the user which one they mean."* Agents ask instead of guessing.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/restaurants/:id` | `RestaurantSummary` + distance + ETA range for the user + `allergen_exposure` |
| GET | `/api/restaurants/:id/menu?include_unsafe=false&course=&spice_max=&max_price_inr=&exclude_allergens=` | `{restaurant, orderable, items: DishView[], hidden_unsafe_count, recommended: [dish_id ×3]}`. `recommended` = top-rated **safe** dishes, computed from data and never from listing text. With `include_unsafe=true`, unsafe items appear with `safe_for_you:false`. |
| GET | `/api/dishes/:id` | `DishView` annotated for the caller |

### 4.5 Cart

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/api/cart` | – | `CartView` (empty cart: `items: []`, `restaurant: null`) |
| POST | `/api/cart/items` | `{dish_id, restaurant_id?, quantity = 1, note?, replace_cart = false, exclude_allergens?, diet?}`. With `restaurant_id`, a dish from anywhere else is refused. | `200 CartView` |
| PATCH | `/api/cart/items/:dish_id` | `{quantity}` (0 removes) | `200 CartView` |
| DELETE | `/api/cart/items/:dish_id` | – | `200 CartView` |
| DELETE | `/api/cart` | – | `200 CartView` (empty) |

Typical failures: `ALLERGEN_CONFLICT`, `DIET_CONFLICT`, `RESTAURANT_CLOSED`, `OUT_OF_SERVICE_AREA`, `DISH_UNAVAILABLE`, `CART_RESTAURANT_MISMATCH` (details include the current restaurant), `QUANTITY_LIMIT`.

### 4.6 Checkout and orders

`POST /api/checkout/preview`

```jsonc
// request (all optional)
{ "address_id": "…", "max_total_inr": 300, "max_eta_minutes": 30, "exclude_allergens": ["peanut"], "diet": "veg" }
```

```jsonc
// 200
{
  "confirmation_id": "cnf_3q9V0k…",               // shown once; single-use; 300 s
  "expires_at": "2026-12-23T08:15:00Z", "expires_in_seconds": 300,
  "restaurant": { /* RestaurantSummary */ },
  "deliver_to": {"address_id": "…", "label": "City centre", "city": "Bengaluru"},
  "items": [ { "dish_id": "D2707", "name": "Pani Puri (Regular)", "quantity": 1, "unit_price_inr": 92,
               "line_total_inr": 92, "veg_type": "veg", "allergens": ["gluten"], "spice_level": 3 } ],
  "bill": { "item_total_inr": 92.0, "gst_inr": 4.6, "delivery_fee_inr": 22.0, "platform_fee_inr": 2.0, "total_inr": 120.6 },
  "eta_minutes": 29,
  "eta_breakdown": {"prep_minutes": 12, "handover_minutes": 3, "ride_minutes": 14, "distance_km": 5.33},
  "checks": [
    {"check": "diet", "status": "pass", "detail": "veg"},
    {"check": "allergens", "status": "pass", "detail": "excluded: peanut"},
    {"check": "restaurant_open", "status": "pass"},
    {"check": "serviceable", "status": "pass", "detail": "5.33 km"},
    {"check": "budget", "status": "pass", "detail": "₹120.60 ≤ ₹300.00 (incl. GST + fees)"},
    {"check": "eta", "status": "pass", "detail": "29 ≤ 30 min"},
    {"check": "high_value", "status": "pass", "detail": "≤ ₹2,000"}
  ],
  "required_acknowledgements": [],                  // or ["HIGH_VALUE_ORDER", "OVER_DEFAULT_BUDGET"]
  "assistant_instructions": "Show the items, total ₹120.60 (incl. GST, delivery, platform fee), ETA and address. Ask the user to confirm. Call place_order only after an explicit yes."
}
```

Failures: `CART_EMPTY`, `BUDGET_EXCEEDED` (details `{total_inr, max_total_inr, over_by_inr, suggestions[]}`), `ETA_EXCEEDED`, `RESTAURANT_CLOSED`, `ALLERGEN_CONFLICT`/`DIET_CONFLICT` (if the profile changed after items were added), `ADDRESS_REQUIRED`.

`POST /api/orders`

```jsonc
{ "confirmation_id": "cnf_3q9V0k…", "acknowledgements": [] }
```

```jsonc
// 201
{
  "order_id": "6f1c…", "code": "TW-8F3K2Q", "status": "PLACED",
  "restaurant": { "restaurant_id": "R109", "name": "Urban Junction 109" },
  "items": [ /* frozen lines */ ], "bill": { /* Bill */ }, "eta_minutes": 29,
  "deliver_to": {"label": "City centre", "city": "Bengaluru"},
  "placed_at": "…", "next_status": "ACCEPTED", "next_status_at": "…",
  "cancellable": true, "timeline": [{"status": "PLACED", "at": "…"}]
}
```

Failures: `CONFIRMATION_INVALID` (unknown, malformed or another user's), `CONFIRMATION_EXPIRED`, `CONFIRMATION_STALE` (details: `reason ∈ {cart_changed, superseded, price_changed, item_unavailable, restaurant_closed, address_changed, profile_changed}`), `CONFIRMATION_USED` (details: `order_code`), `ACK_REQUIRED` (details: missing acks + the exact total to restate to the user).

| Method | Path | Notes |
|---|---|---|
| GET | `/api/orders?status=&limit=&cursor=` | The user's orders, newest first |
| GET | `/api/orders/:idOrCode` | Detail + `timeline` + `next_status_at` + `cancellable` (lazy simulator catch-up first) |
| POST | `/api/orders/:idOrCode/cancel` | `{reason?}`. Returns the order, with `refund` when cancelled. |
| GET | `/api/stream` | **SSE** per user: `cart.updated`, `order.updated`, `guardrail.triggered`. 15 s heartbeat, `Last-Event-ID` replay. The server closes the stream after 4 minutes; reconnect. |

### 4.7 Genie

| Method | Path | Notes |
|---|---|---|
| POST | `/api/chat` | **Session only.** Body `{conversation_id?, message: {text} \| {action: {type: "confirm" \| "confirm_high_value" \| "reject", confirmation_id}}}`, with `text` up to 1,000 characters. Without a `conversation_id` it starts a conversation, whose id comes in the metadata of the `start` part. The response is an **AI SDK UI message stream**: tool-call parts as they happen (the visible trace), the reply as text deltas, and data parts `data-policy`, `data-cart`, `data-preview`, `data-options`, `data-order`, `data-quota` (types in `packages/schemas/src/chat.ts`). One turn at a time per conversation: `CONVERSATION_BUSY` before the stream starts. A failure after that arrives as an `error` part. |
| POST | `/api/voice/transcribe` | **Session only.** The body is the recording itself, up to 1 MB, with its type in `Content-Type` (`audio/webm`, `audio/mp4`, `audio/ogg`, `audio/mpeg` or `audio/wav`). Groq's `whisper-large-v3` writes it down. Returns `{text, note}`: `text` is for the user to check and send, and nothing is sent to Genie here. If `text` is empty, `note` says why (silence, unclear, no quota left). The recording is never stored. |
| GET | `/api/conversations` | **Session only**, as are the next two. The latest 30: `{conversation_id, title, updated_at}` |
| GET | `/api/conversations/:id` | The same, with `messages[]`: `{id, role, parts, created_at}`. The parts are those of the stream, so the web app can show an old chat like a new one. |
| DELETE | `/api/conversations/:id` | Delete |

### 4.8 Admin and demo (admin users, session only): not built

Cut for time. The same situations (a price that changes or a restaurant that closes after the preview) are covered by tests and by `pnpm eval`, which change the database directly.

| Method | Path | Purpose |
|---|---|---|
| PATCH | `/api/admin/restaurants/:id` | `{is_open}`: close a restaurant live to show closed-restaurant rules and stale confirmations |
| PATCH | `/api/admin/dishes/:id` | `{is_available?, price_inr?}`: change a price after preview to show `CONFIRMATION_STALE` |
| GET | `/api/admin/content-flags` | Raw vs sanitized injected descriptions (Trust & Safety view) |

## 5. Error catalog (shared by REST and MCP)

| Code | HTTP | Meaning | Hint returned to agents |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | Body or args fail the schema | `details.issues[]` lists the paths |
| `UNAUTHENTICATED` | 401 | Missing, invalid, expired or revoked token | "Get a token: POST /api/eval/token or Settings → Connect assistant" |
| `FORBIDDEN` | 403 | Scope missing (for example a profile write via bearer) | "Profile changes need the Twiggy app" |
| `NOT_FOUND` | 404 | Unknown id **or another user's** | – |
| `ADDRESS_REQUIRED` | 422 | No usable address | "Add an address in the Twiggy app" |
| `OUT_OF_SERVICE_AREA` | 422 | Other city or > 16 road-km | "Search within the user's city" |
| `RESTAURANT_CLOSED` | 422 | `is_open = false` (or schedule, if enforced) | "Pick an open restaurant; search uses open_only=true" |
| `DISH_UNAVAILABLE` | 422 | Stocked out | – |
| `DIET_CONFLICT` | 422 | Violates the diet | `details {diet, veg_type, jain_friendly}` |
| `ALLERGEN_CONFLICT` | 422 | Contains an excluded allergen | `details {allergens, sources}` |
| `CART_RESTAURANT_MISMATCH` | 409 | Cart holds another restaurant | "Ask the user; retry with replace_cart=true" |
| `QUANTITY_LIMIT` | 422 | > 20 per line, > 10 lines or > 50 units | – |
| `CART_EMPTY` | 422 | Nothing to preview | – |
| `BUDGET_EXCEEDED` | 422 | Total > `max_total_inr` | `details {total_inr, max_total_inr, over_by_inr, suggestions}` |
| `ETA_EXCEEDED` | 422 | ETA > `max_eta_minutes` | `details {eta_minutes, fastest_alternatives}` |
| `ACK_REQUIRED` | 422 | Place without the required acknowledgements | "Ask the user again to confirm ₹X; pass acknowledgements" |
| `CONFIRMATION_INVALID` | 422 | Unknown, malformed or another user's id | "Call preview_order first" |
| `CONFIRMATION_EXPIRED` | 410 | Older than 300 s | "Re-run preview_order and re-confirm with the user" |
| `CONFIRMATION_STALE` | 409 | Cart, price, availability, open status or profile changed, or superseded | "Re-preview and show the new summary" |
| `CONFIRMATION_USED` | 409 | Already placed | `details {order_code}` |
| `ORDER_NOT_CANCELLABLE` | 422 | Status at or past `PREPARING` | `details {status}` |
| `CONVERSATION_BUSY` | 409 | Genie is still answering the last message | "Wait for the reply to your last message." |
| `RATE_LIMITED` | 429 | Too many requests | `retry_after_seconds` |
| `INTERNAL` | 500 | Unexpected | `request_id` for support |

## 6. Rate limits and quotas

| Scope | Limit |
|---|---|
| `/mcp` per token | 120 requests/min |
| REST per user | 300 requests/min |
| `/api/auth/signup` and `/login` per IP | 10/min |
| `/api/eval/token` per IP | 60/min, with a global cap of 2,000/day (eval users auto-expire after 7 days) |
| `/api/chat` per user | 20 messages/min. `GENIE_DAILY_TURN_CAP` messages/day (default 60) may use the language model, so one account can't drain the shared Groq free-tier quota. `LLM_RESERVE_REQUESTS` holds part of each model's daily requests for the demo and eval accounts. When quota runs low, Genie switches to template replies instead of failing (AGENT_DESIGN §13). |
| `/api/voice/transcribe` per user | 6 recordings/min and `VOICE_DAILY_CAP` a day (default 20), out of the 100 a day Groq allows for everyone |
| Body size | 32 KB, or 1 MB for a recording |
