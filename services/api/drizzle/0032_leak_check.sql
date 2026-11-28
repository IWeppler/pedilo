ALTER TABLE "orders" ADD COLUMN "leak_check_answer" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "leak_check_answered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_leak_check_answer_check" CHECK ("orders"."leak_check_answer" IS NULL OR "orders"."leak_check_answer" IN ('DELIVERED', 'NOT_DELIVERED'));