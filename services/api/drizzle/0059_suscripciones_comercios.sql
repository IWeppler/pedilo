CREATE TABLE "subscription_payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"month" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"reference" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_payments_amount_check" CHECK ("subscription_payments"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "subscription_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "subscription_terms" (
	"merchant_id" uuid NOT NULL,
	"from_month" text NOT NULL,
	"amount_minor" integer NOT NULL,
	CONSTRAINT "subscription_terms_amount_check" CHECK ("subscription_terms"."amount_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "subscription_terms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_terms" ADD CONSTRAINT "subscription_terms_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscription_payments_month_idx" ON "subscription_payments" USING btree ("merchant_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_terms_month_idx" ON "subscription_terms" USING btree ("merchant_id","from_month");