CREATE TABLE "service_fee_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"amount_minor" integer NOT NULL,
	"starts_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_fee_settings_single_row_check" CHECK ("service_fee_settings"."id" = 1),
	CONSTRAINT "service_fee_settings_amount_check" CHECK ("service_fee_settings"."amount_minor" BETWEEN 0 AND 10000000)
);
--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_amounts_check";--> statement-breakpoint
ALTER TABLE "commission_entries" DROP CONSTRAINT "commission_entries_kind_check";--> statement-breakpoint
ALTER TABLE "commission_entries" DROP CONSTRAINT "commission_entries_order_check";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "service_fee_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "commission_entries_service_fee_unique" ON "commission_entries" USING btree ("order_id") WHERE "commission_entries"."kind" = 'SERVICE_FEE';--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_check" CHECK ("orders"."subtotal_minor" >= 0 AND "orders"."delivery_fee_minor" >= 0 AND "orders"."discount_minor" BETWEEN 0 AND "orders"."subtotal_minor" AND "orders"."platform_discount_minor" >= 0 AND "orders"."service_fee_minor" >= 0 AND "orders"."total_minor" >= 0 AND "orders"."total_minor" = "orders"."subtotal_minor" - "orders"."discount_minor" - "orders"."platform_discount_minor" + "orders"."delivery_fee_minor" + "orders"."service_fee_minor");--> statement-breakpoint
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_kind_check" CHECK ("commission_entries"."kind" IN ('ACCRUED', 'ADJUSTMENT', 'PROMO_CREDIT', 'AD_FEE', 'SERVICE_FEE'));--> statement-breakpoint
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_order_check" CHECK ("commission_entries"."kind" NOT IN ('ACCRUED', 'PROMO_CREDIT', 'SERVICE_FEE') OR "commission_entries"."order_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "service_fee_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- $300 por pedido, sin fecha de inicio: no se cobra hasta que el admin elija desde cuándo (ADR 0049).
INSERT INTO "service_fee_settings" ("id", "amount_minor", "starts_at") VALUES (1, 30000, NULL) ON CONFLICT DO NOTHING;
