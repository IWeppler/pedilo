ALTER TABLE "delivery_zones" ADD COLUMN "max_distance_m" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "age_restricted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cash_pays_with_minor" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "age_confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_zones" ADD CONSTRAINT "delivery_zones_distance_check" CHECK ("delivery_zones"."max_distance_m" IS NULL OR "delivery_zones"."max_distance_m" > 0);