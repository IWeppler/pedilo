CREATE TABLE "order_chat_reads" (
	"order_id" uuid NOT NULL,
	"thread" text NOT NULL,
	"reader" text NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "order_chat_reads_order_id_thread_reader_pk" PRIMARY KEY("order_id","thread","reader")
);
--> statement-breakpoint
CREATE TABLE "order_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"thread" text NOT NULL,
	"sender" text NOT NULL,
	"courier_id" uuid,
	"sender_user_id" uuid,
	"body" text NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_messages_thread_check" CHECK ("order_messages"."thread" IN ('MERCHANT', 'COURIER')),
	CONSTRAINT "order_messages_sender_check" CHECK ("order_messages"."sender" IN ('CUSTOMER', 'MERCHANT', 'COURIER')),
	CONSTRAINT "order_messages_courier_check" CHECK ("order_messages"."thread" <> 'COURIER' OR "order_messages"."courier_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "order_chat_reads" ADD CONSTRAINT "order_chat_reads_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_messages" ADD CONSTRAINT "order_messages_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_messages_order_idx" ON "order_messages" USING btree ("order_id","thread","created_at");