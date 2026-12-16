ALTER TABLE "awards" ADD COLUMN "category" text DEFAULT 'interest' NOT NULL;--> statement-breakpoint
ALTER TABLE "awards" ADD CONSTRAINT "awards_category_ck" CHECK ("awards"."category" in ('service', 'special', 'compulsory', 'interest', 'adventure', 'community', 'physical'));
--> statement-breakpoint
-- 旧奖项按类型归类：Target -> compulsory，专项奖 -> special，成就奖保持默认 interest（之后可在 Edit 里改）
UPDATE "awards" SET "category" = 'compulsory' WHERE "kind" = 'target';
--> statement-breakpoint
UPDATE "awards" SET "category" = 'special' WHERE "kind" = 'specialised';
