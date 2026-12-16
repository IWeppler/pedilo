CREATE TABLE "survey_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audience" text NOT NULL,
	"signup_id" uuid,
	"answers" jsonb NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "survey_responses_audience_check" CHECK ("survey_responses"."audience" IN ('CUSTOMER', 'MERCHANT'))
);
--> statement-breakpoint
ALTER TABLE "survey_responses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_signup_id_interest_signups_id_fk" FOREIGN KEY ("signup_id") REFERENCES "public"."interest_signups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "survey_responses_signup_unique" ON "survey_responses" USING btree ("signup_id");--> statement-breakpoint
CREATE INDEX "survey_responses_audience_idx" ON "survey_responses" USING btree ("audience","created_at");