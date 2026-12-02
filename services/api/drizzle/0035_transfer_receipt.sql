ALTER TABLE "orders" ADD COLUMN "transfer_receipt_path" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "transfer_receipt_at" timestamp with time zone;