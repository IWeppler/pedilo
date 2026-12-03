ALTER TABLE "merchants" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "delay_minutes" integer;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "delay_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_delay_check" CHECK (("merchants"."delay_minutes" IS NULL) = ("merchants"."delay_until" IS NULL) AND ("merchants"."delay_minutes" IS NULL OR "merchants"."delay_minutes" BETWEEN 5 AND 60));