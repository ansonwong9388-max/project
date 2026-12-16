ALTER TABLE "awards" ADD COLUMN "kind" text DEFAULT 'achievement' NOT NULL;--> statement-breakpoint
ALTER TABLE "member_awards" ADD COLUMN "level" text;--> statement-breakpoint
CREATE UNIQUE INDEX "awards_single_target_uq" ON "awards" USING btree ("kind") WHERE "awards"."kind" = 'target';--> statement-breakpoint
ALTER TABLE "awards" ADD CONSTRAINT "awards_kind_ck" CHECK ("awards"."kind" in ('target', 'achievement', 'specialised'));--> statement-breakpoint
ALTER TABLE "member_awards" ADD CONSTRAINT "member_awards_level_ck" CHECK ("member_awards"."level" is null or "member_awards"."level" in ('basic', 'advanced'));--> statement-breakpoint
UPDATE "awards" SET "kind" = CASE "level" WHEN 'target' THEN 'target' WHEN 'special' THEN 'specialised' ELSE 'achievement' END;--> statement-breakpoint
ALTER TABLE "member_awards" DISABLE TRIGGER member_awards_guard_revoked;--> statement-breakpoint
UPDATE "member_awards" ma SET "level" = a."level" FROM "awards" a WHERE a."id" = ma."award_id" AND a."level" IN ('basic', 'advanced');--> statement-breakpoint
ALTER TABLE "member_awards" ENABLE TRIGGER member_awards_guard_revoked;
