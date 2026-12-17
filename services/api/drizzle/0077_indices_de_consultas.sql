CREATE INDEX "order_events_status_idx" ON "order_events" USING btree ("to_status","created_at");--> statement-breakpoint
CREATE INDEX "orders_status_idx" ON "orders" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "orders_merchant_updated_idx" ON "orders" USING btree ("merchant_id","updated_at");--> statement-breakpoint
CREATE INDEX "orders_customer_phone_idx" ON "orders" USING btree (right(regexp_replace("customer_phone", '[^0-9]', '', 'g'), 10));--> statement-breakpoint
CREATE INDEX "deliveries_courier_status_idx" ON "deliveries" USING btree ("courier_id","status");--> statement-breakpoint
CREATE INDEX "deliveries_merchant_updated_idx" ON "deliveries" USING btree ("merchant_id","updated_at");--> statement-breakpoint
CREATE INDEX "deliveries_delivered_idx" ON "deliveries" USING btree ("delivered_at");--> statement-breakpoint
CREATE INDEX "delivery_events_status_idx" ON "delivery_events" USING btree ("to_status","created_at");--> statement-breakpoint
CREATE INDEX "mp_webhook_events_created_idx" ON "mp_webhook_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "refunds_payment_idx" ON "refunds" USING btree ("payment_id","created_at");