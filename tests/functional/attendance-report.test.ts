// 点名报告 PDF：只有 Captain 和 Superadmin 能产生；数字要跟点名记录一致
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { auditLogs, users } from '@/lib/db/schema';
import type { CurrentUser } from '@/lib/server/auth/session';
import { saveAttendance } from '@/lib/server/attendance/service';
import { attendanceReport } from '@/lib/server/attendance/report';
import { renderAttendanceReportPdf } from '@/lib/server/attendance/report-pdf';
import { createRank, createSection } from '@/lib/server/org/service';
import { createPlatoon, setPlatoonLeaders } from '@/lib/server/platoons/service';
import { createUser } from '@/lib/server/users/service';
import { actor, baseInput, err, isoDate, meta, RUN } from './helpers';

let cap: CurrentUser;
let admin: CurrentUser;
let officer: CurrentUser;
let leader: CurrentUser;
let a = '';
let b = '';
let gone = '';
let seq = 0;

beforeAll(async () => {
  cap = await actor('dev.captain');
  officer = await actor('dev.officer');
  const [sa] = await db.select().from(users).where(eq(users.accountType, 'superadmin'));
  admin = { id: sa.id, sessionId: 't', username: sa.username, fullName: sa.fullName, accountType: 'superadmin', isSuperadmin: true, isCaptain: false, mustChangePassword: false, sectionId: null, rankId: null };
  const sectionId = (await createSection(cap, { name: `QA RP ${RUN}` }, meta))!.id;
  const rankId = (await createRank(cap, { sectionId, name: 'QA Private' }, meta))!.id;
  const P = (await createPlatoon(cap, { sectionId, name: `QA RP ${RUN} One` }, meta))!.id;
  const person = async () => {
    const input = await baseInput({ sectionId, rankId, platoonId: P, fullName: `QA RP ${RUN} M${++seq}` } as never);
    return { id: (await createUser(cap, input, meta))!.id, username: input.username as string };
  };
  const l = await person();
  await setPlatoonLeaders(cap, P, { leaderId: l.id, assistantId: null }, meta);
  leader = await actor(l.username);
  a = (await person()).id;
  b = (await person()).id;
  gone = (await person()).id;
  const mark = (date: string, list: [string, 'present' | 'late' | 'absent'][]) => saveAttendance(cap, date, list.map(([userId, to]) => ({ userId, from: null, to })), meta);
  await mark('2021-03-01', [[a, 'present'], [b, 'absent'], [gone, 'late']]);
  await mark('2021-03-08', [[a, 'late'], [b, 'present']]);
  await mark('2021-05-01', [[a, 'absent']]); // 在报告期间之外
  await db.update(users).set({ status: 'inactive', inactiveReasonId: 1 }).where(eq(users.id, gone));
});

describe('attendance report', () => {
  it('only the Captain and superadmin can generate it', async () => {
    for (const who of [officer, leader, await actor('dev.boy')]) {
      expect((await err(() => attendanceReport(who, '2021-03-01', '2021-03-31', meta)))?.code).toBe('FORBIDDEN');
    }
    expect((await attendanceReport(admin, '2021-03-01', '2021-03-31', meta)).members.length).toBeGreaterThan(0);
  });

  it('counts each member inside the period only, including inactive members who were marked', async () => {
    const r = await attendanceReport(cap, '2021-03-01', '2021-03-31', meta);
    const row = (id: string) => r.members.find((m) => m.id === id);
    expect(row(a)).toMatchObject({ present: 1, late: 1, absent: 0, marked: 2, rate: 100 });
    expect(row(b)).toMatchObject({ present: 1, late: 0, absent: 1, marked: 2, rate: 50 });
    expect(row(gone)).toMatchObject({ status: 'inactive', late: 1, marked: 1 });
    expect(r.meetingDays).toBe(2);
    expect(r.totals).toMatchObject({ present: 2, late: 2, absent: 1, marked: 5 });
    // 期间内没被点名的停用成员不列出
    expect((await attendanceReport(cap, '2021-05-01', '2021-05-31', meta)).members.find((m) => m.id === gone)).toBeUndefined();
  });

  it('rejects bad periods', async () => {
    for (const [f, t] of [['2021-03-31', '2021-03-01'], ['2021-02-30', '2021-03-01'], ['2021-01-01', isoDate(3)], ['2000-01-01', '2021-01-01'], [null, '2021-01-01']]) {
      expect((await err(() => attendanceReport(cap, f, t, meta)))?.code).toBe('VALIDATION');
    }
  });

  it('records who generated it and renders a PDF', async () => {
    const r = await attendanceReport(cap, '2021-03-01', '2021-03-31', meta);
    const logs = await db.select().from(auditLogs).where(eq(auditLogs.entityId, '2021-03-01..2021-03-31'));
    expect(logs.some((l) => l.actorId === cap.id && l.action === 'ATTENDANCE_REPORT_GENERATED')).toBe(true);
    const pdf = await renderAttendanceReportPdf(r);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    // 很多成员时会换页
    const many = { ...r, members: Array.from({ length: 120 }, (_, i) => ({ ...r.members[0], id: String(i) })) };
    const big = await renderAttendanceReportPdf(many);
    expect((big.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(2);
  });
});
