CREATE TABLE "promotion_offer_stats" (
	"promotion_id" uuid NOT NULL,
	"day" date NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "promotion_offer_stats_promotion_id_day_pk" PRIMARY KEY("promotion_id","day")
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "source_kind" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "source_id" uuid;--> statement-breakpoint
ALTER TABLE "promotion_offer_stats" ADD CONSTRAINT "promotion_offer_stats_promotion_id_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."promotions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_source_idx" ON "orders" USING btree ("source_kind","source_id") WHERE "orders"."source_kind" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_source_check" CHECK (("orders"."source_kind" IS NULL AND "orders"."source_id" IS NULL) OR ("orders"."source_kind" IN ('BANNER', 'OFFER') AND "orders"."source_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "promotion_offer_stats" ENABLE ROW LEVEL SECURITY;
