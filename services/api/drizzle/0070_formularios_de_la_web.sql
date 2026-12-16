CREATE TABLE "interest_signups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audience" text NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"contact_key" text NOT NULL,
	"city" text NOT NULL,
	"city_key" text NOT NULL,
	"answers" jsonb NOT NULL,
	"source" text,
	"promo_opt_in_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interest_signups_audience_check" CHECK ("interest_signups"."audience" IN ('CUSTOMER', 'MERCHANT', 'COURIER')),
	CONSTRAINT "interest_signups_contact_check" CHECK ("interest_signups"."phone" IS NOT NULL OR "interest_signups"."email" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "interest_signups_contact_unique" ON "interest_signups" USING btree ("audience","contact_key");--> statement-breakpoint
CREATE INDEX "interest_signups_created_idx" ON "interest_signups" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "interest_signups" ENABLE ROW LEVEL SECURITY;
