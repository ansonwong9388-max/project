CREATE TABLE "member_requirement_progress" (
	"user_id" uuid NOT NULL,
	"requirement_id" smallint NOT NULL,
	"done" boolean DEFAULT true NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_requirement_progress_pk" PRIMARY KEY("user_id","requirement_id")
);
--> statement-breakpoint
ALTER TABLE "member_requirement_progress" ADD CONSTRAINT "member_requirement_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_requirement_progress" ADD CONSTRAINT "member_requirement_progress_requirement_id_award_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."award_requirements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_requirement_progress" ADD CONSTRAINT "member_requirement_progress_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER member_requirement_progress_no_delete BEFORE DELETE ON member_requirement_progress FOR EACH ROW EXECUTE FUNCTION forbid_delete();
