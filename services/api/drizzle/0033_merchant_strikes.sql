CREATE TABLE "merchant_strikes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"level" smallint NOT NULL,
	"reason" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_strikes_level_check" CHECK ("merchant_strikes"."level" BETWEEN 1 AND 3)
);
--> statement-breakpoint
ALTER TABLE "merchant_strikes" ADD CONSTRAINT "merchant_strikes_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_strikes_merchant_idx" ON "merchant_strikes" USING btree ("merchant_id","created_at");--> statement-breakpoint
-- Como el resto: RLS activado sin políticas, para cerrar la Data API de Supabase (migración 0004).
ALTER TABLE "merchant_strikes" ENABLE ROW LEVEL SECURITY;
