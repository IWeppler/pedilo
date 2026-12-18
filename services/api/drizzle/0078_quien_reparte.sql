ALTER TABLE "merchants" ADD COLUMN "delivery_couriers" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "team_only" boolean DEFAULT false NOT NULL;