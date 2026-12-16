ALTER TABLE "awards" DROP CONSTRAINT "awards_level_ck";--> statement-breakpoint
ALTER TABLE "awards" ADD CONSTRAINT "awards_level_ck" CHECK ("awards"."level" in ('target', 'basic', 'advanced', 'special'));--> statement-breakpoint
UPDATE "awards" SET "level" = 'target' WHERE lower("name") = 'target award';