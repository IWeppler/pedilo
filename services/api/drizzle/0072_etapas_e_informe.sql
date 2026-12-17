CREATE TABLE "sponsor_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"token_hash" text NOT NULL,
	"orders_since" date,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_viewed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "interest_signups" ADD COLUMN "stage" text DEFAULT 'NEW' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "sponsor_links_token_unique" ON "sponsor_links" USING btree ("token_hash");--> statement-breakpoint
ALTER TABLE "interest_signups" ADD CONSTRAINT "interest_signups_stage_check" CHECK ("interest_signups"."stage" IN ('NEW', 'CONTACTED', 'MEETING', 'JOINED', 'DISCARDED'));--> statement-breakpoint
ALTER TABLE "sponsor_links" ENABLE ROW LEVEL SECURITY;
