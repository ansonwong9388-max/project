ALTER TABLE "award_proposals" ADD COLUMN "officer_approved_by" uuid;--> statement-breakpoint
ALTER TABLE "award_proposals" ADD COLUMN "officer_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "award_proposals" ADD CONSTRAINT "award_proposals_officer_approved_by_users_id_fk" FOREIGN KEY ("officer_approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
