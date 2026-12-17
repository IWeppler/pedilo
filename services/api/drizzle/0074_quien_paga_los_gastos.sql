ALTER TABLE "launch_expenses" DROP CONSTRAINT "launch_expenses_category_check";--> statement-breakpoint
ALTER TABLE "launch_expenses" ADD COLUMN "paid_by" text NOT NULL;--> statement-breakpoint
ALTER TABLE "launch_expenses" ADD CONSTRAINT "launch_expenses_paid_by_check" CHECK ("launch_expenses"."paid_by" IN ('INVESTOR', 'OWN'));--> statement-breakpoint
ALTER TABLE "launch_expenses" ADD CONSTRAINT "launch_expenses_category_check" CHECK ("launch_expenses"."category" IN ('CONTENT', 'ADS', 'PRINT', 'INFRA', 'TAX', 'OTHER'));