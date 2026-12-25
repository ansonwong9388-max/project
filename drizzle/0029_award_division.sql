ALTER TABLE "awards" ADD COLUMN "division" text DEFAULT 'senior' NOT NULL;--> statement-breakpoint
ALTER TABLE "awards" ADD CONSTRAINT "awards_division_ck" CHECK ("awards"."division" in ('senior', 'junior'));--> statement-breakpoint
ALTER TABLE "awards" DROP CONSTRAINT "awards_category_ck";--> statement-breakpoint
ALTER TABLE "awards" ADD CONSTRAINT "awards_category_ck" CHECK ("awards"."category" in ('service', 'special', 'compulsory', 'interest', 'adventure', 'community', 'physical', 'level'));
