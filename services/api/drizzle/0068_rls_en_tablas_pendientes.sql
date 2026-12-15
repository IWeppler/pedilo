-- Tablas creadas sin RLS. La API entra como dueña de las tablas y no cambia; sin políticas, la clave pública no lee nada.
ALTER TABLE "order_chat_reads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "admin_push_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "usage_preferences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_favorites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "merchant_listing_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "featured_placements" ENABLE ROW LEVEL SECURITY;
