CREATE TABLE "awards" (
	"id" "smallserial" PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_awards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"award_id" smallint NOT NULL,
	"user_id" uuid NOT NULL,
	"awarded_on" date NOT NULL,
	"note" text,
	"awarded_by" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_awards_revoke_ck" CHECK (("member_awards"."revoked_at" is null) = ("member_awards"."revoked_by" is null) and ("member_awards"."revoked_at" is null) = ("member_awards"."revoke_reason" is null))
);
--> statement-breakpoint
ALTER TABLE "member_awards" ADD CONSTRAINT "member_awards_award_id_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."awards"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_awards" ADD CONSTRAINT "member_awards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_awards" ADD CONSTRAINT "member_awards_awarded_by_users_id_fk" FOREIGN KEY ("awarded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_awards" ADD CONSTRAINT "member_awards_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "awards_name_lower_uq" ON "awards" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "member_awards_user_idx" ON "member_awards" USING btree ("user_id","awarded_on");--> statement-breakpoint
CREATE INDEX "member_awards_award_idx" ON "member_awards" USING btree ("award_id","awarded_on");