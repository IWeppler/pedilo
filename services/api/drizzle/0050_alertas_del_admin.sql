CREATE TABLE "admin_push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"user_agent" text,
	"last_success_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification_outbox" ALTER COLUMN "merchant_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_push_subscriptions_endpoint_unique" ON "admin_push_subscriptions" USING btree ("endpoint");--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_merchant_check" CHECK ("notification_outbox"."audience" = 'ADMIN' OR "notification_outbox"."merchant_id" IS NOT NULL);