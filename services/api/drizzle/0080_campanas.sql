CREATE TABLE "campaign_stats" (
	"campaign_id" uuid NOT NULL,
	"day" date NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"adds" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "campaign_stats_campaign_id_day_pk" PRIMARY KEY("campaign_id","day")
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"city_id" uuid NOT NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"image_path" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"daily_from_minute" integer,
	"daily_to_minute" integer,
	"weekdays" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"sponsor_name" text,
	"product_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"merchant_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"food_type_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaigns_dates_check" CHECK ("campaigns"."ends_at" > "campaigns"."starts_at"),
	CONSTRAINT "campaigns_daily_check" CHECK (("campaigns"."daily_from_minute" IS NULL AND "campaigns"."daily_to_minute" IS NULL) OR ("campaigns"."daily_from_minute" BETWEEN 0 AND 1439 AND "campaigns"."daily_to_minute" BETWEEN 0 AND 1440))
);
--> statement-breakpoint
CREATE TABLE "home_dayparts" (
	"key" text PRIMARY KEY NOT NULL,
	"food_type_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_source_check";--> statement-breakpoint
ALTER TABLE "campaign_stats" ADD CONSTRAINT "campaign_stats_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaigns_city_idx" ON "campaigns" USING btree ("city_id","ends_at");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_source_check" CHECK (("orders"."source_kind" IS NULL AND "orders"."source_id" IS NULL) OR ("orders"."source_kind" IN ('BANNER', 'OFFER', 'CAMPAIGN') AND "orders"."source_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaign_stats" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "home_dayparts" ENABLE ROW LEVEL SECURITY;