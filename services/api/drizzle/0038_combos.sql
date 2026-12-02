CREATE TABLE "combo_items" (
	"combo_product_id" uuid NOT NULL,
	"component_product_id" uuid NOT NULL,
	"quantity" smallint DEFAULT 1 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "combo_items_combo_product_id_component_product_id_pk" PRIMARY KEY("combo_product_id","component_product_id"),
	CONSTRAINT "combo_items_quantity_check" CHECK ("combo_items"."quantity" BETWEEN 1 AND 20),
	CONSTRAINT "combo_items_not_self_check" CHECK ("combo_items"."combo_product_id" <> "combo_items"."component_product_id")
);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "combo_items" jsonb;--> statement-breakpoint
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_combo_product_id_products_id_fk" FOREIGN KEY ("combo_product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_component_product_id_products_id_fk" FOREIGN KEY ("component_product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "combo_items_component_idx" ON "combo_items" USING btree ("component_product_id");--> statement-breakpoint
ALTER TABLE "combo_items" ENABLE ROW LEVEL SECURITY;