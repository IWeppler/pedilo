CREATE TABLE "delivery_ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"courier_id" uuid NOT NULL,
	"merchant_id" uuid NOT NULL,
	"rater_user_id" uuid,
	"reference" text NOT NULL,
	"stars" smallint NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_ratings_kind_check" CHECK ("delivery_ratings"."kind" IN ('COURIER_BY_CUSTOMER', 'COURIER_BY_MERCHANT', 'PICKUP_BY_COURIER')),
	CONSTRAINT "delivery_ratings_stars_check" CHECK ("delivery_ratings"."stars" BETWEEN 1 AND 5),
	CONSTRAINT "delivery_ratings_comment_check" CHECK ("delivery_ratings"."comment" IS NULL OR char_length("delivery_ratings"."comment") <= 500)
);
--> statement-breakpoint
ALTER TABLE "delivery_ratings" ADD CONSTRAINT "delivery_ratings_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_ratings" ADD CONSTRAINT "delivery_ratings_courier_id_courier_profiles_id_fk" FOREIGN KEY ("courier_id") REFERENCES "public"."courier_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_ratings" ADD CONSTRAINT "delivery_ratings_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_ratings_delivery_kind_unique" ON "delivery_ratings" USING btree ("delivery_id","kind");--> statement-breakpoint
CREATE INDEX "delivery_ratings_courier_idx" ON "delivery_ratings" USING btree ("courier_id","created_at");--> statement-breakpoint
CREATE INDEX "delivery_ratings_merchant_idx" ON "delivery_ratings" USING btree ("merchant_id","created_at");--> statement-breakpoint
ALTER TABLE "delivery_ratings" ENABLE ROW LEVEL SECURITY;