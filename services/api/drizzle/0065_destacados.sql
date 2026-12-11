CREATE TABLE "featured_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"city_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"price_minor" integer NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "featured_placements_dates_check" CHECK ("featured_placements"."ends_at" > "featured_placements"."starts_at"),
	CONSTRAINT "featured_placements_price_check" CHECK ("featured_placements"."price_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ad_settings" ADD COLUMN "featured_daily_minor" integer DEFAULT 150000 NOT NULL;--> statement-breakpoint
ALTER TABLE "ad_settings" ADD COLUMN "max_featured_per_city" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "featured_placements" ADD CONSTRAINT "featured_placements_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "featured_placements" ADD CONSTRAINT "featured_placements_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "featured_placements_city_idx" ON "featured_placements" USING btree ("city_id","ends_at");--> statement-breakpoint
ALTER TABLE "ad_settings" ADD CONSTRAINT "ad_settings_featured_check" CHECK ("ad_settings"."featured_daily_minor" >= 0 AND "ad_settings"."max_featured_per_city" BETWEEN 1 AND 5);