import { and, asc, desc, eq, gte, inArray, isNotNull, lt, sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { attendanceRecords, attendanceStatusEnum, platoons, ranks, sections, users } from '@/lib/db/schema';
import { writeAudit } from '@/lib/server/audit';
import type { CurrentUser } from '@/lib/server/auth/session';
import { isOfficerOrAbove, type MemberScope } from '@/lib/server/authz';
import { AppError, forbidden } from '@/lib/server/errors';
import type { RequestMeta } from '@/lib/server/request';

/*
 * 点名：
 * - 看和点名：军官 / Captain / Superadmin 全部；Platoon Leader 和 Assistant Leader 只有自己的 Platoon
 * - 成员本人只能看自己的记录（My profile）；其他人（包括有 users.view 的人）都看不到
 * 记录不能删除，清掉点名 = status 改成 null。
 */

const MAX_ROWS = 500;

export type AttendanceStatus = (typeof attendanceStatusEnum.enumValues)[number];
/** from = 画面上原本的状态，用来发现别人同时改了 */
export type AttendanceChange = { userId: string; from: AttendanceStatus | null; to: AttendanceStatus | null };
/** 'all' = 可点全部；{ platoonId } = 只能点这个 Platoon；null = 不能点 */
/** 'selfId' = Helper 军官：可以看全部，但只能点自己 */
export type MarkScope = 'all' | { platoonId: number } | { selfId: string } | null;

/** 马来西亚时间的今天 */
export const todayMy = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export function isAttendanceDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= '2000-01-01' && v <= todayMy();
}
const isStatus = (v: unknown): v is AttendanceStatus | null => v === null || attendanceStatusEnum.enumValues.includes(v as AttendanceStatus);
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const isSmallId = (n: number) => Number.isInteger(n) && n > 0 && n <= 32767;
const yearOf = (v: unknown) => {
  const y = Number(v);
  return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : Number(todayMy().slice(0, 4));
};
const inYear = (y: number) => and(gte(attendanceRecords.attendanceDate, `${y}-01-01`), lt(attendanceRecords.attendanceDate, `${y + 1}-01-01`));

/** 名单看得到全部的人：军官以上（包括只能点自己的 Helper） */
export const viewsAll = (m: MarkScope): m is 'all' | { selfId: string } => m === 'all' || (m !== null && 'selfId' in m);

/** 军阶叫 Helper 的军官（Captain 和 Superadmin 不算） */
async function isHelperOfficer(actor: CurrentUser) {
  if (actor.isCaptain || actor.isSuperadmin) return false;
  const [r] = await db.select({ name: ranks.name }).from(users).innerJoin(ranks, eq(ranks.id, users.rankId)).where(eq(users.id, actor.id));
  return r?.name.trim().toLowerCase() === 'helper';
}

export async function markScope(actor: CurrentUser): Promise<MarkScope> {
  if (await isOfficerOrAbove(actor)) return (await isHelperOfficer(actor)) ? { selfId: actor.id } : 'all';
  const [me] = await db
    .select({ platoonId: users.platoonId, role: users.platoonRole })
    .from(users)
    .innerJoin(platoons, and(eq(platoons.id, users.platoonId), eq(platoons.isActive, true)))
    .where(and(eq(users.id, actor.id), eq(users.status, 'active')));
  return me?.role && me.platoonId ? { platoonId: me.platoonId } : null;
}
export function canMark(scope: MarkScope, member: { id: string; platoonId: number | null }) {
  if (scope === null) return false;
  if (scope === 'all') return true;
  if ('selfId' in scope) return member.id === scope.selfId;
  return member.platoonId === scope.platoonId;
}

/** 点名页能看的成员范围（跟能点的范围一样）；null = 不能打开 */
function viewScope(actor: CurrentUser, marks: MarkScope): MemberScope | null {
  if (viewsAll(marks)) return 'all';
  if (marks) return { sections: actor.sectionId ? [actor.sectionId] : [], platoonId: marks.platoonId };
  return null;
}

/** 能不能打开点名页（用来决定要不要显示按钮） */
export async function canOpenAttendance(actor: CurrentUser) {
  return (await markScope(actor)) !== null;
}

/** 能不能看某位成员的点名记录：本人、他目前 Platoon 的 Leader / Assistant、军官以上 */
export async function canSeeMemberAttendance(actor: CurrentUser, member: { id: string; platoonId: number | null }) {
  if (actor.id === member.id) return true;
  const marks = await markScope(actor);
  return viewsAll(marks) || canMark(marks, member);
}

/** 点名名单：范围内的在籍成员，按组别、Platoon、姓名排序 */
async function attendanceRoster(scope: MemberScope, platoonId: number | null) {
  const where: SQL[] = [eq(users.accountType, 'member'), eq(users.status, 'active')];
  if (scope !== 'all') {
    where.push(scope.sections.length ? inArray(users.sectionId, scope.sections) : sql`false`);
    if (scope.platoonId !== null) where.push(eq(users.platoonId, scope.platoonId));
  }
  if (platoonId !== null) where.push(eq(users.platoonId, platoonId));
  return db
    .select({
      id: users.id,
      fullName: users.fullName,
      sectionName: sections.name,
      rankName: ranks.name,
      platoonId: users.platoonId,
      platoonName: platoons.name,
      platoonRole: users.platoonRole,
    })
    .from(users)
    .leftJoin(sections, eq(sections.id, users.sectionId))
    .leftJoin(ranks, eq(ranks.id, users.rankId))
    .leftJoin(platoons, eq(platoons.id, users.platoonId))
    .where(and(...where))
    .orderBy(asc(sections.sortOrder), sql`${platoons.sortOrder} NULLS LAST`, asc(platoons.name), asc(users.fullName), asc(users.id))
    .limit(MAX_ROWS);
}
export type RosterRow = Awaited<ReturnType<typeof attendanceRoster>>[number] & { editable: boolean };

/** 某一天的名单和已储存的点名；platoon 有值时只看那个 Platoon */
export async function getAttendance(actor: CurrentUser, date: string, platoon?: unknown) {
  const marks = await markScope(actor);
  const scope = viewScope(actor, marks);
  if (!scope) throw forbidden();
  if (!isAttendanceDate(date)) throw new AppError('VALIDATION', 'Enter a valid date.');
  let platoonInfo: { id: number; name: string } | null = null;
  if (platoon !== undefined && platoon !== null && platoon !== '') {
    const id = Number(platoon);
    const [p] = isSmallId(id) ? await db.select({ id: platoons.id, name: platoons.name }).from(platoons).where(eq(platoons.id, id)) : [];
    if (!p) throw new AppError('NOT_FOUND', 'Platoon not found.');
    platoonInfo = p;
  }
  const rows = await attendanceRoster(scope, platoonInfo?.id ?? null);
  const roster: RosterRow[] = rows.map((r) => ({ ...r, editable: canMark(marks, { id: r.id, platoonId: r.platoonId }) }));
  const saved: Record<string, AttendanceStatus> = {};
  if (roster.length) {
    const found = await db
      .select({ userId: attendanceRecords.userId, status: attendanceRecords.status })
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.attendanceDate, date), inArray(attendanceRecords.userId, roster.map((r) => r.id))));
    for (const r of found) if (r.status) saved[r.userId] = r.status;
  }
  return { roster, saved, platoon: platoonInfo, canMarkAny: roster.some((r) => r.editable) };
}

/** 储存点名：只送有改动的人。任何一人不符合就整批不改 */
export async function saveAttendance(actor: CurrentUser, date: unknown, input: unknown, meta: RequestMeta) {
  const marks = await markScope(actor);
  if (!marks) throw new AppError('FORBIDDEN', 'Only platoon leaders and officers can take attendance.');
  if (!isAttendanceDate(date)) throw new AppError('VALIDATION', 'Enter a valid date. It cannot be in the future.');
  if (!Array.isArray(input) || !input.length) throw new AppError('VALIDATION', 'Nothing has changed.');
  if (input.length > MAX_ROWS) throw new AppError('VALIDATION', `Save at most ${MAX_ROWS} members at a time.`);
  const changes: AttendanceChange[] = [];
  for (const c of input as (Partial<AttendanceChange> | null)[]) {
    if (!c || !isUuid(c.userId) || !isStatus(c.from) || !isStatus(c.to)) throw new AppError('VALIDATION', 'Invalid request.');
    changes.push({ userId: c.userId, from: c.from, to: c.to });
  }
  const ids = changes.map((c) => c.userId);
  if (new Set(ids).size !== ids.length) throw new AppError('VALIDATION', 'Invalid request.');

  return db.transaction(async (tx) => {
    // 同一天的储存排队进行；还没有记录的人没有行可以锁，所以锁日期
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('attendance'), hashtext(${date}))`);
    const members = await tx
      .select({ id: users.id, platoonId: users.platoonId })
      .from(users)
      .where(and(inArray(users.id, ids), eq(users.accountType, 'member'), eq(users.status, 'active')));
    if (members.length !== ids.length) throw new AppError('NOT_FOUND', 'Member not found.');
    if (!members.every((m) => canMark(marks, m))) throw new AppError('FORBIDDEN', typeof marks === 'object' && marks && 'selfId' in marks ? 'You can only take your own attendance. Nothing was saved.' : 'You can only take attendance for your own platoon. Nothing was saved.');
    const platoonOf = new Map(members.map((m) => [m.id, m.platoonId]));

    const rows = await tx
      .select()
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.attendanceDate, date), inArray(attendanceRecords.userId, ids)));
    const current = new Map(rows.map((r) => [r.userId, r.status]));
    if (changes.some((c) => (current.get(c.userId) ?? null) !== c.from)) {
      throw new AppError('CONFLICT', 'Someone else changed this attendance. Nothing was saved. Check the marks and save again.');
    }
    const changed = changes.filter((c) => c.from !== c.to);
    if (!changed.length) throw new AppError('VALIDATION', 'Nothing has changed.');
    await tx
      .insert(attendanceRecords)
      .values(changed.map((c) => ({ userId: c.userId, attendanceDate: date, status: c.to, platoonId: platoonOf.get(c.userId) ?? null, markedBy: actor.id })))
      .onConflictDoUpdate({
        target: [attendanceRecords.attendanceDate, attendanceRecords.userId],
        set: { status: sql`excluded.status`, platoonId: sql`excluded.platoon_id`, markedBy: actor.id, updatedAt: new Date() },
      });
    await writeAudit(tx, { actorId: actor.id, meta }, changed.map((c) => ({
      action: 'ATTENDANCE_MARKED',
      entityType: 'attendance_records',
      entityId: `${date}:${c.userId}`,
      before: { status: c.from },
      after: { status: c.to, platoonId: platoonOf.get(c.userId) ?? null },
    })));
    return { count: changed.length };
  });
}

type Totals = { present: number; late: number; absent: number };
const emptyTotals = (): Totals => ({ present: 0, late: 0, absent: 0 });

/** 一位成员的点名记录（呼叫前要先用 canSeeMemberAttendance 检查） */
export async function memberAttendance(userId: string, year?: unknown) {
  const y = yearOf(year);
  const [counts, recent] = await Promise.all([
    db
      .select({ status: attendanceRecords.status, n: sql<number>`count(*)::int` })
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.userId, userId), isNotNull(attendanceRecords.status), inYear(y)))
      .groupBy(attendanceRecords.status),
    db
      .select({ date: attendanceRecords.attendanceDate, status: attendanceRecords.status })
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.userId, userId), isNotNull(attendanceRecords.status)))
      .orderBy(desc(attendanceRecords.attendanceDate))
      .limit(10),
  ]);
  const totals = emptyTotals();
  for (const c of counts) if (c.status) totals[c.status] = c.n;
  return { year: y, totals, recent: recent as { date: string; status: AttendanceStatus }[] };
}
export type MemberAttendance = Awaited<ReturnType<typeof memberAttendance>>;

/** 本人某一年的完整点名记录（新到旧）和有记录的年份；只能传自己的 id */
export async function ownAttendanceYear(userId: string, year?: unknown) {
  const y = yearOf(year);
  const [summary, records, yearRows] = await Promise.all([
    memberAttendance(userId, y),
    db
      .select({ date: attendanceRecords.attendanceDate, status: attendanceRecords.status })
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.userId, userId), isNotNull(attendanceRecords.status), inYear(y)))
      .orderBy(desc(attendanceRecords.attendanceDate))
      .limit(400),
    db
      .select({ y: sql<number>`distinct extract(year from ${attendanceRecords.attendanceDate})::int` })
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.userId, userId), isNotNull(attendanceRecords.status))),
  ]);
  const years = [...new Set([Number(todayMy().slice(0, 4)), y, ...yearRows.map((r) => Number(r.y))])].sort((a, b) => b - a);
  return { year: y, years, totals: summary.totals, records: records as { date: string; status: AttendanceStatus }[] };
}

/** 每个 Platoon 当年的点名总数（按点名当时所在的 Platoon 计算）；只回传 actor 能点名的 Platoon */
export async function platoonAttendance(actor: CurrentUser, year?: unknown) {
  const marks = await markScope(actor);
  if (!marks) return {};
  const rows = await db
    .select({ platoonId: attendanceRecords.platoonId, status: attendanceRecords.status, n: sql<number>`count(*)::int` })
    .from(attendanceRecords)
    .where(and(
      viewsAll(marks) ? isNotNull(attendanceRecords.platoonId) : eq(attendanceRecords.platoonId, marks.platoonId),
      isNotNull(attendanceRecords.status), inYear(yearOf(year)),
    ))
    .groupBy(attendanceRecords.platoonId, attendanceRecords.status);
  const out: Record<number, Totals> = {};
  for (const r of rows) {
    if (r.platoonId === null || !r.status) continue;
    (out[r.platoonId] ??= emptyTotals())[r.status] = r.n;
  }
  return out;
}
export type PlatoonAttendance = Awaited<ReturnType<typeof platoonAttendance>>;

/** 今天每个 Platoon 的 出席 / 迟到 / 缺席 人数；只给军官、Captain、Superadmin（其他人回传 null） */
export async function platoonAttendanceToday(actor: CurrentUser) {
  if (!viewsAll(await markScope(actor))) return null;
  const date = todayMy();
  const rows = await db
    .select({ platoonId: attendanceRecords.platoonId, status: attendanceRecords.status, n: sql<number>`count(*)::int` })
    .from(attendanceRecords)
    .where(and(eq(attendanceRecords.attendanceDate, date), isNotNull(attendanceRecords.platoonId), isNotNull(attendanceRecords.status)))
    .groupBy(attendanceRecords.platoonId, attendanceRecords.status);
  const byPlatoon: Record<number, Totals> = {};
  for (const r of rows) {
    if (r.platoonId === null || !r.status) continue;
    (byPlatoon[r.platoonId] ??= emptyTotals())[r.status] = r.n;
  }
  return { date, byPlatoon };
}
export type PlatoonAttendanceToday = NonNullable<Awaited<ReturnType<typeof platoonAttendanceToday>>>;
