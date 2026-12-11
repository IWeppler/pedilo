ALTER TABLE "payments" ADD COLUMN "provider_preference_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_provider_preference_unique" ON "payments" USING btree ("provider_preference_id");
