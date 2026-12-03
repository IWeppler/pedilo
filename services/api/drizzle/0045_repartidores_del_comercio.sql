CREATE TABLE "merchant_couriers" (
	"merchant_id" uuid NOT NULL,
	"courier_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_couriers_merchant_id_courier_id_pk" PRIMARY KEY("merchant_id","courier_id")
);
--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "priority_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchant_couriers" ADD CONSTRAINT "merchant_couriers_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_couriers" ADD CONSTRAINT "merchant_couriers_courier_id_courier_profiles_id_fk" FOREIGN KEY ("courier_id") REFERENCES "public"."courier_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_couriers" ADD CONSTRAINT "merchant_couriers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_couriers_courier_idx" ON "merchant_couriers" USING btree ("courier_id");--> statement-breakpoint
ALTER TABLE "merchant_couriers" ENABLE ROW LEVEL SECURITY;
