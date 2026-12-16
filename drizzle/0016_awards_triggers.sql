-- 奖项的数据库保护：不可删除（奖项只停用，颁发记录只收回）；已收回的颁发记录不能再改
CREATE TRIGGER awards_no_delete BEFORE DELETE ON awards FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER member_awards_no_delete BEFORE DELETE ON member_awards FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_revoked_member_award() RETURNS trigger AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'A revoked award cannot be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER member_awards_guard_revoked BEFORE UPDATE ON member_awards FOR EACH ROW EXECUTE FUNCTION guard_revoked_member_award();
