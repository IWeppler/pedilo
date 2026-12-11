CREATE TABLE "merchant_listing_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"require_card_payment" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_listing_settings_single_row_check" CHECK ("merchant_listing_settings"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "card_payment_exempt" boolean DEFAULT false NOT NULL;