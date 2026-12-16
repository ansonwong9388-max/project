ALTER TABLE "awards" DROP CONSTRAINT "awards_level_ck";--> statement-breakpoint
ALTER TABLE "awards" ADD CONSTRAINT "awards_level_ck" CHECK ("awards"."level" in ('basic', 'advanced', 'special'));