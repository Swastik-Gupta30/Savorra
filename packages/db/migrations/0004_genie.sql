CREATE TABLE "llm_quota" (
	"model" text PRIMARY KEY NOT NULL,
	"requests_left" integer,
	"tokens_left" integer,
	"blocked_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "busy_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "conversations_by_user" ON "conversations" USING btree ("user_id","updated_at" DESC NULLS LAST);