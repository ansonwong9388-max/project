ALTER TABLE "awards" ADD COLUMN "tiered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "member_awards" DROP CONSTRAINT "member_awards_level_ck";--> statement-breakpoint
ALTER TABLE "member_awards" ADD CONSTRAINT "member_awards_level_ck" CHECK ("member_awards"."level" is null or "member_awards"."level" in ('basic', 'advanced', 'bronze', 'silver', 'gold'));--> statement-breakpoint
ALTER TABLE "award_requirements" DROP CONSTRAINT "award_requirements_level_ck";--> statement-breakpoint
ALTER TABLE "award_requirements" ADD CONSTRAINT "award_requirements_level_ck" CHECK ("award_requirements"."level" in ('basic', 'advanced', 'target', 'bronze', 'silver', 'gold'));--> statement-breakpoint
UPDATE "awards" SET "tiered" = true WHERE "kind" = 'specialised' AND lower("name") = 'scholastics';
