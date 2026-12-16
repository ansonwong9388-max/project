CREATE TABLE "award_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"award_id" smallint NOT NULL,
	"user_id" uuid NOT NULL,
	"level" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requirement_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"member_award_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "award_proposals_level_ck" CHECK ("award_proposals"."level" in ('basic', 'advanced')),
	CONSTRAINT "award_proposals_status_ck" CHECK ("award_proposals"."status" in ('pending', 'approved', 'rejected', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "award_requirements" (
	"id" "smallserial" PRIMARY KEY NOT NULL,
	"award_id" smallint NOT NULL,
	"level" text NOT NULL,
	"text" text NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "award_requirements_level_ck" CHECK ("award_requirements"."level" in ('basic', 'advanced'))
);
--> statement-breakpoint
ALTER TABLE "award_proposals" ADD CONSTRAINT "award_proposals_award_id_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."awards"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "award_proposals" ADD CONSTRAINT "award_proposals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "award_proposals" ADD CONSTRAINT "award_proposals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "award_proposals" ADD CONSTRAINT "award_proposals_member_award_id_member_awards_id_fk" FOREIGN KEY ("member_award_id") REFERENCES "public"."member_awards"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "award_requirements" ADD CONSTRAINT "award_requirements_award_id_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."awards"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "award_proposals_user_idx" ON "award_proposals" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "award_proposals_status_idx" ON "award_proposals" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "award_proposals_pending_uq" ON "award_proposals" USING btree ("user_id","award_id","level") WHERE "award_proposals"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "award_requirements_award_idx" ON "award_requirements" USING btree ("award_id","level");
--> statement-breakpoint
CREATE TRIGGER award_requirements_no_delete BEFORE DELETE ON award_requirements FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER award_proposals_no_delete BEFORE DELETE ON award_proposals FOR EACH ROW EXECUTE FUNCTION forbid_delete();
