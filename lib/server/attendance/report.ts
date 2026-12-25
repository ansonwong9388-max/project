import { and, asc, eq, gte, isNotNull, lte, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { attendanceRecords, platoons, sections, users } from '@/lib/db/schema';
import { writeAudit } from '@/lib/server/audit';
import type { CurrentUser } from '@/lib/server/auth/session';
import { AppError, forbidden } from '@/lib/server/errors';
import type { RequestMeta } from '@/lib/server/request';
import { isAttendanceDate } from './service';

/*
 * 点名报告（PDF）：只有 Captain 和 Superadmin 能产生。
 * 每位成员一行：出席 / 迟到 / 缺席次数和出席率。包括期间内有点名记录的已停用成员。
 */

const MAX_DAYS = 366 * 5;

export const canGenerateAttendanceReport = (actor: CurrentUser) => actor.isCaptain || actor.isSuperadmin;

export async function attendanceReport(actor: CurrentUser, from: unknown, to: unknown, meta: RequestMeta) {
  if (!canGenerateAttendanceReport(actor)) throw forbidden();
  if (!isAttendanceDate(from) || !isAttendanceDate(to)) throw new AppError('VALIDATION', 'Enter valid dates. They cannot be in the future.');
  if (from > to) throw new AppError('VALIDATION', 'The start date must be on or before the end date.');
  const days = (Date.parse(to) - Date.parse(from)) / 864e5 + 1;
  if (days > MAX_DAYS) throw new AppError('VALIDATION', 'Choose a period of at most 5 years.');

  const inRange = and(
    eq(attendanceRecords.userId, users.id),
    gte(attendanceRecords.attendanceDate, from),
    lte(attendanceRecords.attendanceDate, to),
    isNotNull(attendanceRecords.status),
  );
  const count = (status: 'present' | 'late' | 'absent') => sql<number>`count(*) filter (where ${attendanceRecords.status} = ${status})::int`;

  const [rows, [meetings]] = await Promise.all([
    db
      .select({
        id: users.id,
        fullName: users.fullName,
        status: users.status,
        sectionName: sections.name,
        platoonName: platoons.name,
        present: count('present'),
        late: count('late'),
        absent: count('absent'),
      })
      .from(users)
      .leftJoin(sections, eq(sections.id, users.sectionId))
      .leftJoin(platoons, eq(platoons.id, users.platoonId))
      .leftJoin(attendanceRecords, inRange)
      .where(and(eq(users.accountType, 'member'), or(eq(users.status, 'active'), isNotNull(attendanceRecords.userId))))
      .groupBy(users.id, sections.name, sections.sortOrder, platoons.name, platoons.sortOrder)
      .orderBy(asc(sections.sortOrder), sql`${platoons.sortOrder} NULLS LAST`, asc(platoons.name), asc(users.fullName), asc(users.id)),
    db
      .select({ n: sql<number>`count(distinct ${attendanceRecords.attendanceDate})::int` })
      .from(attendanceRecords)
      .where(and(gte(attendanceRecords.attendanceDate, from), lte(attendanceRecords.attendanceDate, to), isNotNull(attendanceRecords.status))),
  ]);

  const members = rows.map((r) => {
    const marked = r.present + r.late + r.absent;
    return { ...r, marked, rate: marked ? Math.round(((r.present + r.late) / marked) * 100) : null };
  });
  const totals = members.reduce((t, m) => ({ present: t.present + m.present, late: t.late + m.late, absent: t.absent + m.absent }), { present: 0, late: 0, absent: 0 });
  const marked = totals.present + totals.late + totals.absent;

  // 报告含所有成员的出席资料：每次产生都留下记录
  await db.transaction((tx) =>
    writeAudit(tx, { actorId: actor.id, meta }, {
      action: 'ATTENDANCE_REPORT_GENERATED', entityType: 'attendance_records', entityId: `${from}..${to}`,
      after: { from, to, members: members.length },
    }),
  );

  return {
    from, to,
    generatedAt: new Date(),
    generatedBy: actor.fullName,
    meetingDays: meetings?.n ?? 0,
    totals: { ...totals, marked, rate: marked ? Math.round(((totals.present + totals.late) / marked) * 100) : null },
    members,
  };
}
export type AttendanceReport = Awaited<ReturnType<typeof attendanceReport>>;

/**
 * Excel 报告用：期间内每一天、每位成员的出席状态（只含有标记的记录）。
 * 权限和审计已经在 attendanceReport 做过，这里只负责取数据。
 */
export async function attendanceReportDetail(from: string, to: string) {
  const rows = await db
    .select({ userId: attendanceRecords.userId, date: attendanceRecords.attendanceDate, status: attendanceRecords.status })
    .from(attendanceRecords)
    .where(and(gte(attendanceRecords.attendanceDate, from), lte(attendanceRecords.attendanceDate, to), isNotNull(attendanceRecords.status)))
    .orderBy(asc(attendanceRecords.attendanceDate));
  const dates = [...new Set(rows.map((r) => r.date))];
  const marks = new Map<string, Map<string, 'present' | 'late' | 'absent'>>();
  for (const r of rows) {
    if (!r.status) continue;
    let m = marks.get(r.userId);
    if (!m) marks.set(r.userId, (m = new Map()));
    m.set(r.date, r.status);
  }
  return { dates, marks };
}
export type AttendanceDetail = Awaited<ReturnType<typeof attendanceReportDetail>>;
