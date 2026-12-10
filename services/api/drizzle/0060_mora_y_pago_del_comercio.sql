CREATE TABLE "merchant_billing_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"provider_preference_id" text,
	"checkout_url" text,
	"provider_payment_id" text,
	"unallocated_minor" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "merchant_billing_checkouts_amount_check" CHECK ("merchant_billing_checkouts"."amount_minor" > 0 AND "merchant_billing_checkouts"."unallocated_minor" >= 0),
	CONSTRAINT "merchant_billing_checkouts_status_check" CHECK ("merchant_billing_checkouts"."status" IN ('PENDING', 'APPROVED'))
);
--> statement-breakpoint
ALTER TABLE "merchant_billing_checkouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "settlement_payments" DROP CONSTRAINT "settlement_payments_method_check";--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "billing_paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "billing_pause_exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "subscription_terms" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "merchant_billing_checkouts" ADD CONSTRAINT "merchant_billing_checkouts_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_billing_checkouts_merchant_idx" ON "merchant_billing_checkouts" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_billing_checkouts_payment_unique" ON "merchant_billing_checkouts" USING btree ("provider_payment_id");--> statement-breakpoint
ALTER TABLE "settlement_payments" ADD CONSTRAINT "settlement_payments_method_check" CHECK ("settlement_payments"."method" IN ('TRANSFER', 'CASH', 'OTHER', 'MERCADO_PAGO'));