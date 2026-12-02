CREATE TABLE "ad_banner_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"banner_id" uuid NOT NULL,
	"action" text NOT NULL,
	"reason" text,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ad_banner_stats" (
	"banner_id" uuid NOT NULL,
	"day" date NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ad_banner_stats_banner_id_day_pk" PRIMARY KEY("banner_id","day")
);
--> statement-breakpoint
CREATE TABLE "ad_banners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"city_id" uuid NOT NULL,
	"title" text NOT NULL,
	"image_path" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"rejection_reason" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"price_minor" integer DEFAULT 0 NOT NULL,
	"paused_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_banners_status_check" CHECK ("ad_banners"."status" IN ('DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED')),
	CONSTRAINT "ad_banners_dates_check" CHECK ("ad_banners"."ends_at" > "ad_banners"."starts_at"),
	CONSTRAINT "ad_banners_price_check" CHECK ("ad_banners"."price_minor" >= 0),
	CONSTRAINT "ad_banners_rejected_check" CHECK ("ad_banners"."status" <> 'REJECTED' OR "ad_banners"."rejection_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "ad_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"banner_daily_minor" integer NOT NULL,
	"max_banners_per_city" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_settings_single_row_check" CHECK ("ad_settings"."id" = 1),
	CONSTRAINT "ad_settings_values_check" CHECK ("ad_settings"."banner_daily_minor" >= 0 AND "ad_settings"."max_banners_per_city" BETWEEN 1 AND 50)
);
--> statement-breakpoint
ALTER TABLE "commission_entries" DROP CONSTRAINT "commission_entries_kind_check";--> statement-breakpoint
ALTER TABLE "ad_banner_events" ADD CONSTRAINT "ad_banner_events_banner_id_ad_banners_id_fk" FOREIGN KEY ("banner_id") REFERENCES "public"."ad_banners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_banner_stats" ADD CONSTRAINT "ad_banner_stats_banner_id_ad_banners_id_fk" FOREIGN KEY ("banner_id") REFERENCES "public"."ad_banners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_banners" ADD CONSTRAINT "ad_banners_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_banners" ADD CONSTRAINT "ad_banners_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_banner_events_banner_idx" ON "ad_banner_events" USING btree ("banner_id","created_at");--> statement-breakpoint
CREATE INDEX "ad_banners_city_idx" ON "ad_banners" USING btree ("city_id","status","ends_at");--> statement-breakpoint
CREATE INDEX "ad_banners_merchant_idx" ON "ad_banners" USING btree ("merchant_id","created_at");--> statement-breakpoint
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_kind_check" CHECK ("commission_entries"."kind" IN ('ACCRUED', 'ADJUSTMENT', 'PROMO_CREDIT', 'AD_FEE'));--> statement-breakpoint
ALTER TABLE "ad_banners" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ad_banner_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ad_banner_stats" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ad_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Valores iniciales; se cambian desde el admin (Moderación publicitaria).
INSERT INTO "ad_settings" ("id", "banner_daily_minor", "max_banners_per_city") VALUES (1, 200000, 6) ON CONFLICT DO NOTHING;