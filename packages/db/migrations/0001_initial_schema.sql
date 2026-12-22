CREATE TYPE "public"."cart_status" AS ENUM('active', 'checked_out', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."course" AS ENUM('main', 'breakfast', 'snack', 'side', 'dessert');--> statement-breakpoint
CREATE TYPE "public"."diet" AS ENUM('nonveg', 'eggetarian', 'veg', 'jain');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."preview_status" AS ENUM('active', 'consumed', 'superseded', 'invalidated', 'expired');--> statement-breakpoint
CREATE TYPE "public"."token_kind" AS ENUM('session', 'pat', 'eval', 'agent');--> statement-breakpoint
CREATE TYPE "public"."veg_type" AS ENUM('veg', 'egg', 'nonveg');--> statement-breakpoint
CREATE TABLE "addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"label" text NOT NULL,
	"line1" text NOT NULL,
	"city" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "addresses_label_length" CHECK (char_length("addresses"."label") BETWEEN 1 AND 30),
	CONSTRAINT "addresses_line1_length" CHECK (char_length("addresses"."line1") BETWEEN 1 AND 120),
	CONSTRAINT "addresses_coordinates" CHECK ("addresses"."lat" BETWEEN -90 AND 90 AND "addresses"."lng" BETWEEN -180 AND 180)
);
--> statement-breakpoint
CREATE TABLE "auth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "token_kind" NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"display_prefix" text NOT NULL,
	"name" text,
	"scopes" text[] DEFAULT '{catalog:read,cart:write,orders:write}' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "auth_tokens_name_length" CHECK (char_length("auth_tokens"."name") <= 40)
);
--> statement-breakpoint
CREATE TABLE "cart_items" (
	"cart_id" uuid NOT NULL,
	"dish_id" text NOT NULL,
	"quantity" smallint NOT NULL,
	"note" text,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_items_cart_id_dish_id_pk" PRIMARY KEY("cart_id","dish_id"),
	CONSTRAINT "cart_items_quantity" CHECK ("cart_items"."quantity" BETWEEN 1 AND 20),
	CONSTRAINT "cart_items_note_length" CHECK (char_length("cart_items"."note") <= 100)
);
--> statement-breakpoint
CREATE TABLE "carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"restaurant_id" text,
	"status" "cart_status" DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cities" (
	"name" text PRIMARY KEY NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"center_lat" double precision NOT NULL,
	"center_lng" double precision NOT NULL,
	"timezone" text DEFAULT 'Asia/Kolkata' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dataset_meta" (
	"dataset" text PRIMARY KEY NOT NULL,
	"restaurants_sha256" text NOT NULL,
	"dishes_sha256" text NOT NULL,
	"enrichment_version" integer NOT NULL,
	"seeded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dishes" (
	"id" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	"name" text NOT NULL,
	"base_name" text NOT NULL,
	"variant" text,
	"veg_type" "veg_type" NOT NULL,
	"jain_friendly" boolean NOT NULL,
	"spice_level" smallint NOT NULL,
	"allergens" text[] NOT NULL,
	"inferred_allergens" text[] DEFAULT '{}' NOT NULL,
	"effective_allergens" text[] NOT NULL,
	"course" "course" NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"price_paise" integer NOT NULL,
	"prep_minutes" smallint NOT NULL,
	"rating" numeric(2, 1) NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL,
	CONSTRAINT "dishes_id_format" CHECK ("dishes"."id" ~ '^D[0-9]{4}$'),
	CONSTRAINT "dishes_variant" CHECK ("dishes"."variant" IN ('Combo', 'Large', 'Regular', 'Special')),
	CONSTRAINT "dishes_spice" CHECK ("dishes"."spice_level" BETWEEN 0 AND 5),
	CONSTRAINT "dishes_price" CHECK ("dishes"."price_paise" > 0),
	CONSTRAINT "dishes_prep" CHECK ("dishes"."prep_minutes" BETWEEN 1 AND 120),
	CONSTRAINT "dishes_rating" CHECK ("dishes"."rating" BETWEEN 0 AND 5),
	CONSTRAINT "dishes_jain_is_veg" CHECK (NOT "dishes"."jain_friendly" OR "dishes"."veg_type" = 'veg'),
	CONSTRAINT "dishes_known_allergens" CHECK ("dishes"."effective_allergens" <@ ARRAY['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'fish', 'sesame', 'mustard']::text[]),
	CONSTRAINT "dishes_effective_covers_all" CHECK (("dishes"."allergens" || "dishes"."inferred_allergens") <@ "dishes"."effective_allergens")
);
--> statement-breakpoint
CREATE TABLE "guardrail_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"subject" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"parts" jsonb NOT NULL,
	"usage" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_role" CHECK ("messages"."role" IN ('user', 'assistant', 'event'))
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"from_status" "order_status",
	"to_status" "order_status" NOT NULL,
	"actor" text NOT NULL,
	"note" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_events_actor" CHECK ("order_events"."actor" IN ('user', 'simulator', 'system'))
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"order_id" uuid NOT NULL,
	"dish_id" text NOT NULL,
	"name" text NOT NULL,
	"veg_type" "veg_type" NOT NULL,
	"allergens" text[] NOT NULL,
	"spice_level" smallint NOT NULL,
	"unit_price_paise" integer NOT NULL,
	"quantity" smallint NOT NULL,
	"line_total_paise" integer NOT NULL,
	CONSTRAINT "order_items_order_id_dish_id_pk" PRIMARY KEY("order_id","dish_id"),
	CONSTRAINT "order_items_price" CHECK ("order_items"."unit_price_paise" > 0),
	CONSTRAINT "order_items_quantity" CHECK ("order_items"."quantity" BETWEEN 1 AND 20),
	CONSTRAINT "order_items_line_total" CHECK ("order_items"."line_total_paise" = "order_items"."unit_price_paise" * "order_items"."quantity")
);
--> statement-breakpoint
CREATE TABLE "order_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"confirmation_hash" "bytea" NOT NULL,
	"user_id" uuid NOT NULL,
	"cart_id" uuid NOT NULL,
	"cart_version" integer NOT NULL,
	"address_id" uuid NOT NULL,
	"restaurant_id" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"snapshot_hash" "bytea" NOT NULL,
	"total_paise" integer NOT NULL,
	"request_constraints" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"required_acks" text[] DEFAULT '{}' NOT NULL,
	"status" "preview_status" DEFAULT 'active' NOT NULL,
	"created_via" "token_kind" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "order_previews_confirmation_hash_unique" UNIQUE("confirmation_hash"),
	CONSTRAINT "order_previews_total" CHECK ("order_previews"."total_paise" > 0),
	CONSTRAINT "order_previews_acks" CHECK ("order_previews"."required_acks" <@ ARRAY['HIGH_VALUE_ORDER', 'OVER_DEFAULT_BUDGET']::text[]),
	CONSTRAINT "order_previews_expiry" CHECK ("order_previews"."expires_at" > "order_previews"."created_at"),
	CONSTRAINT "order_previews_consumed_once" CHECK (("order_previews"."status" = 'consumed') = ("order_previews"."consumed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"user_id" uuid NOT NULL,
	"restaurant_id" text NOT NULL,
	"preview_id" uuid NOT NULL,
	"status" "order_status" DEFAULT 'PLACED' NOT NULL,
	"address_snapshot" jsonb NOT NULL,
	"item_total_paise" integer NOT NULL,
	"gst_paise" integer NOT NULL,
	"delivery_fee_paise" integer NOT NULL,
	"platform_fee_paise" integer NOT NULL,
	"total_paise" integer NOT NULL,
	"distance_km" numeric(5, 2) NOT NULL,
	"eta_minutes" smallint NOT NULL,
	"placed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_transition_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "orders_code_unique" UNIQUE("code"),
	CONSTRAINT "orders_preview_id_unique" UNIQUE("preview_id"),
	CONSTRAINT "orders_item_total" CHECK ("orders"."item_total_paise" > 0),
	CONSTRAINT "orders_fees" CHECK ("orders"."gst_paise" >= 0 AND "orders"."delivery_fee_paise" >= 0 AND "orders"."platform_fee_paise" >= 0),
	CONSTRAINT "orders_bill_adds_up" CHECK ("orders"."total_paise" = "orders"."item_total_paise" + "orders"."gst_paise" + "orders"."delivery_fee_paise" + "orders"."platform_fee_paise"),
	CONSTRAINT "orders_eta" CHECK ("orders"."eta_minutes" > 0),
	CONSTRAINT "orders_cancel_reason_length" CHECK (char_length("orders"."cancel_reason") <= 200),
	CONSTRAINT "orders_finished_have_no_next_step" CHECK (("orders"."status" IN ('DELIVERED', 'CANCELLED')) = ("orders"."next_transition_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"cuisine" text NOT NULL,
	"description_raw" text NOT NULL,
	"description_safe" text NOT NULL,
	"content_flags" text[] DEFAULT '{}' NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"rating" numeric(2, 1) NOT NULL,
	"open_hours" text NOT NULL,
	"opens_at" time NOT NULL,
	"closes_at" time NOT NULL,
	"is_open" boolean NOT NULL,
	"price_band" smallint NOT NULL,
	"allergen_exposure" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_sha256" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurants_id_format" CHECK ("restaurants"."id" ~ '^R[0-9]{3}$'),
	CONSTRAINT "restaurants_rating" CHECK ("restaurants"."rating" BETWEEN 0 AND 5),
	CONSTRAINT "restaurants_price_band" CHECK ("restaurants"."price_band" BETWEEN 1 AND 4)
);
--> statement-breakpoint
CREATE TABLE "tool_calls" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"token_id" uuid,
	"client_kind" "token_kind",
	"client_name" text,
	"interface" text NOT NULL,
	"tool" text NOT NULL,
	"args" jsonb NOT NULL,
	"outcome" text NOT NULL,
	"latency_ms" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_calls_interface" CHECK ("tool_calls"."interface" IN ('mcp', 'rest'))
);
--> statement-breakpoint
CREATE TABLE "user_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"diet" "diet" NOT NULL,
	"allergens" text[] DEFAULT '{}' NOT NULL,
	"custom_allergen_terms" text[] DEFAULT '{}' NOT NULL,
	"default_budget_paise" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_profiles_known_allergens" CHECK ("user_profiles"."allergens" <@ ARRAY['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'fish', 'sesame', 'mustard']::text[]),
	CONSTRAINT "user_profiles_custom_terms" CHECK (cardinality("user_profiles"."custom_allergen_terms") <= 10),
	CONSTRAINT "user_profiles_budget_range" CHECK ("user_profiles"."default_budget_paise" BETWEEN 5000 AND 5000000)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" "citext",
	"password_hash" text,
	"display_name" text NOT NULL,
	"is_eval" boolean DEFAULT false NOT NULL,
	"is_admin" boolean DEFAULT false NOT NULL,
	"quota_class" text DEFAULT 'public' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_display_name_length" CHECK (char_length("users"."display_name") BETWEEN 1 AND 60),
	CONSTRAINT "users_quota_class" CHECK ("users"."quota_class" IN ('public', 'reserved')),
	CONSTRAINT "users_have_credentials" CHECK ("users"."is_eval" OR ("users"."email" IS NOT NULL AND "users"."password_hash" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_city_cities_name_fk" FOREIGN KEY ("city") REFERENCES "public"."cities"("name") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardrail_events" ADD CONSTRAINT "guardrail_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_previews" ADD CONSTRAINT "order_previews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_previews" ADD CONSTRAINT "order_previews_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_previews" ADD CONSTRAINT "order_previews_address_id_addresses_id_fk" FOREIGN KEY ("address_id") REFERENCES "public"."addresses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_previews" ADD CONSTRAINT "order_previews_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_preview_id_order_previews_id_fk" FOREIGN KEY ("preview_id") REFERENCES "public"."order_previews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_city_cities_name_fk" FOREIGN KEY ("city") REFERENCES "public"."cities"("name") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_token_id_auth_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."auth_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "addresses_one_default" ON "addresses" USING btree ("user_id") WHERE "addresses"."is_default" AND "addresses"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "auth_tokens_user" ON "auth_tokens" USING btree ("user_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "carts_one_active_per_user" ON "carts" USING btree ("user_id") WHERE "carts"."status" = 'active';--> statement-breakpoint
CREATE INDEX "dishes_restaurant" ON "dishes" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX "dishes_name_trgm" ON "dishes" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "dishes_effective_allergen" ON "dishes" USING gin ("effective_allergens");--> statement-breakpoint
CREATE INDEX "guardrail_events_user_at" ON "guardrail_events" USING btree ("user_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_by_conversation" ON "messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "order_events_by_order" ON "order_events" USING btree ("order_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_previews_one_active_per_cart" ON "order_previews" USING btree ("cart_id") WHERE "order_previews"."status" = 'active';--> statement-breakpoint
CREATE INDEX "orders_user_recent" ON "orders" USING btree ("user_id","placed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "orders_due" ON "orders" USING btree ("next_transition_at") WHERE "orders"."status" NOT IN ('DELIVERED', 'CANCELLED');--> statement-breakpoint
CREATE INDEX "restaurants_city_open" ON "restaurants" USING btree ("city","is_open");--> statement-breakpoint
CREATE INDEX "restaurants_name_trgm" ON "restaurants" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "tool_calls_user_at" ON "tool_calls" USING btree ("user_id","at" DESC NULLS LAST);