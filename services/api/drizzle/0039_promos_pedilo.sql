CREATE TABLE "platform_promotion_cities" (
	"promotion_id" uuid NOT NULL,
	"city_id" uuid NOT NULL,
	CONSTRAINT "platform_promotion_cities_promotion_id_city_id_pk" PRIMARY KEY("promotion_id","city_id")
);
--> statement-breakpoint
CREATE TABLE "platform_promotion_merchants" (
	"promotion_id" uuid NOT NULL,
	"merchant_id" uuid NOT NULL,
	CONSTRAINT "platform_promotion_merchants_promotion_id_merchant_id_pk" PRIMARY KEY("promotion_id","merchant_id")
);
--> statement-breakpoint
CREATE TABLE "platform_promotion_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"promotion_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"customer_user_id" uuid,
	"discount_minor" integer NOT NULL,
	"status" text DEFAULT 'APPLIED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reversed_at" timestamp with time zone,
	CONSTRAINT "platform_promotion_redemptions_status_check" CHECK ("platform_promotion_redemptions"."status" IN ('APPLIED', 'REVERSED')),
	CONSTRAINT "platform_promotion_redemptions_discount_check" CHECK ("platform_promotion_redemptions"."discount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "platform_promotions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"code" text,
	"title" text NOT NULL,
	"benefit" text NOT NULL,
	"value" integer NOT NULL,
	"min_subtotal_minor" integer DEFAULT 0 NOT NULL,
	"max_discount_minor" integer,
	"all_cities" boolean DEFAULT true NOT NULL,
	"all_merchants" boolean DEFAULT true NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"max_redemptions" integer,
	"per_customer_limit" integer,
	"redemptions_count" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_promotions_kind_check" CHECK ("platform_promotions"."kind" IN ('AUTO', 'COUPON', 'WELCOME')),
	CONSTRAINT "platform_promotions_code_check" CHECK (("platform_promotions"."kind" = 'COUPON') = ("platform_promotions"."code" IS NOT NULL)),
	CONSTRAINT "platform_promotions_value_check" CHECK (("platform_promotions"."benefit" = 'PERCENT' AND "platform_promotions"."value" BETWEEN 1 AND 90) OR ("platform_promotions"."benefit" = 'FIXED' AND "platform_promotions"."value" > 0) OR ("platform_promotions"."benefit" = 'FREE_DELIVERY' AND "platform_promotions"."value" = 0)),
	CONSTRAINT "platform_promotions_limits_check" CHECK ("platform_promotions"."min_subtotal_minor" >= 0 AND ("platform_promotions"."max_discount_minor" IS NULL OR "platform_promotions"."max_discount_minor" > 0)),
	CONSTRAINT "platform_promotions_redemptions_check" CHECK ("platform_promotions"."redemptions_count" >= 0 AND ("platform_promotions"."max_redemptions" IS NULL OR "platform_promotions"."max_redemptions" > 0) AND ("platform_promotions"."per_customer_limit" IS NULL OR "platform_promotions"."per_customer_limit" > 0)),
	CONSTRAINT "platform_promotions_dates_check" CHECK ("platform_promotions"."ends_at" IS NULL OR "platform_promotions"."ends_at" > "platform_promotions"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_amounts_check";--> statement-breakpoint
ALTER TABLE "commission_entries" DROP CONSTRAINT "commission_entries_kind_check";--> statement-breakpoint
ALTER TABLE "commission_entries" DROP CONSTRAINT "commission_entries_order_check";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "platform_discount_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "platform_promotion_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "platform_promotion_label" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "platform_promotion_title" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "platform_coupon_code" text;--> statement-breakpoint
ALTER TABLE "platform_promotion_cities" ADD CONSTRAINT "platform_promotion_cities_promotion_id_platform_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."platform_promotions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_promotion_cities" ADD CONSTRAINT "platform_promotion_cities_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_promotion_merchants" ADD CONSTRAINT "platform_promotion_merchants_promotion_id_platform_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."platform_promotions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_promotion_merchants" ADD CONSTRAINT "platform_promotion_merchants_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_promotion_redemptions" ADD CONSTRAINT "platform_promotion_redemptions_promotion_id_platform_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."platform_promotions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_promotion_redemptions_order_unique" ON "platform_promotion_redemptions" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "platform_promotion_redemptions_customer_idx" ON "platform_promotion_redemptions" USING btree ("promotion_id","customer_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_promotions_code_unique" ON "platform_promotions" USING btree ("code") WHERE "platform_promotions"."code" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "commission_entries_promo_credit_unique" ON "commission_entries" USING btree ("order_id") WHERE "commission_entries"."kind" = 'PROMO_CREDIT';--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_check" CHECK ("orders"."subtotal_minor" >= 0 AND "orders"."delivery_fee_minor" >= 0 AND "orders"."discount_minor" BETWEEN 0 AND "orders"."subtotal_minor" AND "orders"."platform_discount_minor" >= 0 AND "orders"."total_minor" >= 0 AND "orders"."total_minor" = "orders"."subtotal_minor" - "orders"."discount_minor" - "orders"."platform_discount_minor" + "orders"."delivery_fee_minor");--> statement-breakpoint
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_kind_check" CHECK ("commission_entries"."kind" IN ('ACCRUED', 'ADJUSTMENT', 'PROMO_CREDIT'));--> statement-breakpoint
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_order_check" CHECK ("commission_entries"."kind" NOT IN ('ACCRUED', 'PROMO_CREDIT') OR "commission_entries"."order_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "platform_promotions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "platform_promotion_cities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "platform_promotion_merchants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "platform_promotion_redemptions" ENABLE ROW LEVEL SECURITY;