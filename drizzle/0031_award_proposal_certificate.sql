CREATE TABLE "award_proposal_certificates" (
	"proposal_id" uuid PRIMARY KEY NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "award_proposal_certificates_size_ck" CHECK (octet_length("award_proposal_certificates"."data") <= 2097152)
);
--> statement-breakpoint
ALTER TABLE "award_proposal_certificates" ADD CONSTRAINT "award_proposal_certificates_proposal_id_award_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."award_proposals"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER award_proposal_certificates_no_delete BEFORE DELETE ON award_proposal_certificates FOR EACH ROW EXECUTE FUNCTION forbid_delete();
