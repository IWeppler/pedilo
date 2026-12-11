CREATE TABLE "usage_preferences" (
	"user_id" uuid NOT NULL,
	"app" text NOT NULL,
	"opt_out" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_preferences_user_id_app_pk" PRIMARY KEY("user_id","app"),
	CONSTRAINT "usage_preferences_app_check" CHECK ("usage_preferences"."app" IN ('courier', 'merchant'))
);
--> statement-breakpoint
ALTER TABLE "usage_preferences" ADD CONSTRAINT "usage_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;