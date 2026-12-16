ALTER TABLE "awards" ADD COLUMN "level" text DEFAULT 'basic' NOT NULL;--> statement-breakpoint
ALTER TABLE "awards" ADD CONSTRAINT "awards_level_ck" CHECK ("awards"."level" in ('basic', 'advanced'));