-- 点名记录不可删除（清掉点名 = status 改成 null）
CREATE TRIGGER attendance_records_no_delete BEFORE DELETE ON attendance_records FOR EACH ROW EXECUTE FUNCTION forbid_delete();
