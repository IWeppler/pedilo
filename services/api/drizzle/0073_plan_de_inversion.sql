CREATE TABLE "launch_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"spent_on" date NOT NULL,
	"category" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"note" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "launch_expenses_category_check" CHECK ("launch_expenses"."category" IN ('ADS', 'PRINT', 'INFRA', 'TAX', 'OTHER')),
	CONSTRAINT "launch_expenses_amount_check" CHECK ("launch_expenses"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "launch_expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "launch_plan" (
	"id" integer PRIMARY KEY NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "launch_plan_single_check" CHECK ("launch_plan"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "launch_plan" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sponsor_links" ADD COLUMN "includes_plan" boolean DEFAULT false NOT NULL;