CREATE TABLE "delivery_surcharges" (
	"city_id" uuid PRIMARY KEY NOT NULL,
	"percent" smallint NOT NULL,
	"reason" text NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_surcharges_percent_check" CHECK ("delivery_surcharges"."percent" BETWEEN 1 AND 200),
	CONSTRAINT "delivery_surcharges_reason_check" CHECK ("delivery_surcharges"."reason" IN ('RAIN', 'DEMAND'))
);
--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_amounts_check";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_surcharge_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_surcharges" ADD CONSTRAINT "delivery_surcharges_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_check" CHECK ("orders"."subtotal_minor" >= 0 AND "orders"."delivery_fee_minor" >= 0 AND "orders"."delivery_surcharge_minor" BETWEEN 0 AND "orders"."delivery_fee_minor" AND "orders"."discount_minor" BETWEEN 0 AND "orders"."subtotal_minor" AND "orders"."platform_discount_minor" >= 0 AND "orders"."service_fee_minor" >= 0 AND "orders"."total_minor" >= 0 AND "orders"."total_minor" = "orders"."subtotal_minor" - "orders"."discount_minor" - "orders"."platform_discount_minor" + "orders"."delivery_fee_minor" + "orders"."service_fee_minor");--> statement-breakpoint
ALTER TABLE "delivery_surcharges" ENABLE ROW LEVEL SECURITY;
