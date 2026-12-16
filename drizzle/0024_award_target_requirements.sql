ALTER TABLE "award_proposals" DROP CONSTRAINT "award_proposals_level_ck";--> statement-breakpoint
ALTER TABLE "award_requirements" DROP CONSTRAINT "award_requirements_level_ck";--> statement-breakpoint
ALTER TABLE "award_proposals" ADD CONSTRAINT "award_proposals_level_ck" CHECK ("award_proposals"."level" in ('basic', 'advanced', 'target'));--> statement-breakpoint
ALTER TABLE "award_requirements" ADD CONSTRAINT "award_requirements_level_ck" CHECK ("award_requirements"."level" in ('basic', 'advanced', 'target'));