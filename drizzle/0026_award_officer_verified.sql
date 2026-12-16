ALTER TABLE "awards" ADD COLUMN "officer_verified" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "awards" SET "officer_verified" = true WHERE "kind" = 'target' OR lower("name") = 'first aid';
