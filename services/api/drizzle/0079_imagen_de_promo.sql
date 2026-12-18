ALTER TABLE "promotions" ADD COLUMN "image_path" text;--> statement-breakpoint
ALTER TABLE "promotions" ADD COLUMN "image_status" text;--> statement-breakpoint
ALTER TABLE "promotions" ADD COLUMN "image_rejection_reason" text;--> statement-breakpoint
ALTER TABLE "promotions" ADD COLUMN "image_submitted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "promotions_image_review_idx" ON "promotions" USING btree ("image_status","image_submitted_at") WHERE "promotions"."image_status" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_image_status_check" CHECK (("promotions"."image_path" IS NULL) = ("promotions"."image_status" IS NULL) AND ("promotions"."image_status" IS NULL OR "promotions"."image_status" IN ('IN_REVIEW', 'APPROVED', 'REJECTED')));--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_image_rejected_check" CHECK ("promotions"."image_status" IS DISTINCT FROM 'REJECTED' OR "promotions"."image_rejection_reason" IS NOT NULL);