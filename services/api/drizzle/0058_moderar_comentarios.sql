ALTER TABLE "delivery_ratings" ADD COLUMN "comment_hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_ratings" ADD COLUMN "comment_hidden_by" uuid;--> statement-breakpoint
ALTER TABLE "delivery_ratings" ADD COLUMN "comment_moderation_reason" text;--> statement-breakpoint
ALTER TABLE "merchant_ratings" ADD COLUMN "comment_hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchant_ratings" ADD COLUMN "comment_hidden_by" uuid;--> statement-breakpoint
ALTER TABLE "merchant_ratings" ADD COLUMN "comment_moderation_reason" text;