ALTER TABLE "orders" ADD COLUMN "eta_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "eta_to" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "eta_promised_to" timestamp with time zone;