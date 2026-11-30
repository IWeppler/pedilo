ALTER TABLE "products" ADD COLUMN "barcode" text;--> statement-breakpoint
CREATE INDEX "products_merchant_barcode_idx" ON "products" USING btree ("merchant_id","barcode");