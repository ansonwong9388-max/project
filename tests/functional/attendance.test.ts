// 点名：只有 Platoon Leader / Assistant（自己的 Platoon）和军官能看和点；成员本人只能看自己的
import { beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { attendanceRecords, auditLogs, userPermissionOverrides } from '@/lib/db/schema';
import type { CurrentUser } from '@/lib/server/auth/session';
import { canOpenAttendance, canSeeMemberAttendance, getAttendance, memberAttendance, platoonAttendance, saveAttendance } from '@/lib/server/attendance/service';
import { createRank, createSection } from '@/lib/server/org/service';
import { createPlatoon, setPlatoonLeaders } from '@/lib/server/platoons/service';
import { createUser } from '@/lib/server/users/service';
import { actor, baseInput, err, isoDate, meta, RUN } from './helpers';

let cap: CurrentUser;
let leader: CurrentUser; // P1 的 Leader，没有 users.view
let viewer: CurrentUser; // 有 users.view，不是 Leader
let P1 = 0;
let P2 = 0;
let boy: string; // P1
let other: string; // P2
const DAY = '2020-01-04';
let seq = 0;

const row = async (id: string, date = DAY) =>
  (await db.select().from(attendanceRecords).where(and(eq(attendanceRecords.userId, id), eq(attendanceRecords.attendanceDate, date))))[0];

beforeAll(async () => {
  cap = await actor('dev.captain');
  const sectionId = (await createSection(cap, { name: `QA AT ${RUN}` }, meta))!.id;
  const rankId = (await createRank(cap, { sectionId, name: 'QA Private' }, meta))!.id;
  P1 = (await createPlatoon(cap, { sectionId, name: `QA AT ${RUN} One` }, meta))!.id;
  P2 = (await createPlatoon(cap, { sectionId, name: `QA AT ${RUN} Two` }, meta))!.id;
  const person = async (platoonId: number) => {
    const input = await baseInput({ sectionId, rankId, platoonId, fullName: `QA AT ${RUN} M${++seq}` } as never);
    const { id } = (await createUser(cap, input, meta))!;
    return { id, username: input.username as string };
  };
  const l = await person(P1);
  await setPlatoonLeaders(cap, P1, { leaderId: l.id, assistantId: null }, meta);
  leader = await actor(l.username);
  boy = (await person(P1)).id;
  other = (await person(P2)).id;
  const v = await person(P2);
  await db.insert(userPermissionOverrides).values({ userId: v.id, permissionSlug: 'users.view', effect: 'allow', setBy: cap.id });
  viewer = await actor(v.username);
});

describe('attendance', () => {
  it('a leader saves, updates and clears marks for their own platoon', async () => {
    await saveAttendance(leader, DAY, [{ userId: boy, from: null, to: 'present' }], meta);
    expect((await getAttendance(leader, DAY)).saved[boy]).toBe('present');
    await saveAttendance(leader, DAY, [{ userId: boy, from: 'present', to: 'late' }], meta);
    expect(await row(boy)).toMatchObject({ status: 'late', markedBy: leader.id, platoonId: P1 });
    await saveAttendance(leader, DAY, [{ userId: boy, from: 'late', to: null }], meta);
    expect((await row(boy)).status).toBeNull();
    expect(await db.select().from(auditLogs).where(eq(auditLogs.entityId, `${DAY}:${boy}`))).toHaveLength(3);
  });

  it('a leader sees only their platoon and cannot mark another', async () => {
    const view = await getAttendance(leader, DAY);
    expect(view.roster.every((r) => r.platoonId === P1 && r.editable)).toBe(true);
    expect((await err(() => saveAttendance(leader, DAY, [{ userId: other, from: null, to: 'present' }], meta)))?.code).toBe('FORBIDDEN');
    expect(await row(other)).toBeUndefined();
  });

  it('users.view alone cannot see or mark attendance', async () => {
    expect(await canOpenAttendance(viewer)).toBe(false);
    expect((await err(() => getAttendance(viewer, DAY)))?.code).toBe('FORBIDDEN');
    expect((await err(() => saveAttendance(viewer, DAY, [{ userId: other, from: null, to: 'present' }], meta)))?.code).toBe('FORBIDDEN');
    expect(await platoonAttendance(viewer, 2020)).toEqual({});
    const plain = await actor('dev.boy');
    expect(await canOpenAttendance(plain)).toBe(false);
    expect((await err(() => getAttendance(plain, DAY)))?.code).toBe('FORBIDDEN');
  });

  it('officers mark anyone, and the platoon filter works', async () => {
    await saveAttendance(cap, DAY, [{ userId: other, from: null, to: 'absent' }, { userId: boy, from: null, to: 'present' }], meta);
    const p2 = await getAttendance(cap, DAY, String(P2));
    expect(p2.platoon?.id).toBe(P2);
    expect(p2.roster.map((r) => r.id)).toContain(other);
    expect(p2.roster.every((r) => r.platoonId === P2)).toBe(true);
    expect((await err(() => getAttendance(cap, DAY, '32000')))?.code).toBe('NOT_FOUND');
  });

  it('a member record is visible only to the member, their leader and officers', async () => {
    const boyUser = { id: boy, platoonId: P1 };
    expect(await canSeeMemberAttendance(cap, boyUser)).toBe(true);
    expect(await canSeeMemberAttendance(leader, boyUser)).toBe(true);
    expect(await canSeeMemberAttendance(leader, { id: other, platoonId: P2 })).toBe(false);
    expect(await canSeeMemberAttendance(viewer, boyUser)).toBe(false);
    expect(await canSeeMemberAttendance(viewer, { id: viewer.id, platoonId: P2 })).toBe(true); // 本人
  });

  it('member history and platoon totals count the saved marks', async () => {
    expect((await memberAttendance(boy, 2020)).totals).toEqual({ present: 1, late: 0, absent: 0 });
    expect((await memberAttendance(boy, 2020)).recent[0]).toEqual({ date: DAY, status: 'present' });
    const totals = await platoonAttendance(cap, 2020);
    expect(totals[P1]).toEqual({ present: 1, late: 0, absent: 0 });
    expect(totals[P2]).toEqual({ present: 0, late: 0, absent: 1 });
    // Leader 只看到自己的 Platoon
    expect(Object.keys(await platoonAttendance(leader, 2020))).toEqual([String(P1)]);
  });

  it('rejects stale and simultaneous saves', async () => {
    const day = '2020-02-01';
    const res = await Promise.all((['present', 'absent'] as const).map((to) => err(() => saveAttendance(cap, day, [{ userId: boy, from: null, to }], meta))));
    expect(res.filter((r) => r === null)).toHaveLength(1);
    expect(res.find((r) => r)?.code).toBe('CONFLICT');
  });

  it('rejects bad input', async () => {
    const ok = { userId: boy, from: null, to: 'present' };
    for (const d of ['2020-02-30', '1999-12-31', isoDate(2), '', null]) expect((await err(() => saveAttendance(cap, d, [ok], meta)))?.code).toBe('VALIDATION');
    for (const c of [null, [], {}, [null], [{ ...ok, to: 'sick' }], [{ ...ok, userId: 'x' }], [ok, ok], Array(501).fill(ok)]) {
      expect((await err(() => saveAttendance(cap, '2020-04-01', c, meta)))?.code).toBe('VALIDATION');
    }
  });

  it('records cannot be deleted', async () => {
    await expect(db.delete(attendanceRecords).where(eq(attendanceRecords.userId, boy))).rejects.toThrow();
  });
});
