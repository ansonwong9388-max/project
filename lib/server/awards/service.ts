import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type Tx } from '@/lib/db/client';
import { awardRequirements, awards, memberAwards, memberRequirementProgress, ranks, sections, users } from '@/lib/db/schema';
import type { CurrentUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { auditSnapshot, writeAudit } from '@/lib/server/audit';
import { AppError, forbidden } from '@/lib/server/errors';
import type { RequestMeta } from '@/lib/server/request';
import { cleanName } from '@/lib/validation/text';
import { isTier, TIERS, type Tier } from '@/lib/awards/tiers';
import { isPresidentsAward, presidentGaps } from '@/lib/awards/president';
import { ticksRequirements } from '@/lib/awards/founder';
import { AWARD_CATEGORIES, AWARD_DIVISIONS, CATEGORY_KIND, DIVISION_CATEGORIES, kindFor, type AwardCategory, type AwardDivision } from '@/lib/awards/categories';

/*
 * 奖项：
 * - 所有登入的人都能看奖项清单和得奖名单
 * - 新增 / 修改奖项、颁发、收回：awards.manage（只限军官；Captain 和 Superadmin 天生拥有，其他军官由 Captain 指派）
 * - 不删除：奖项只停用，颁发记录只收回（数据库触发器保证），每一步都写审计
 */

const isSmallId = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 32767;
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const fieldError = (fields: Record<string, string>) => new AppError('VALIDATION', 'Please fix the highlighted fields.', fields);

async function assertManager(actor: CurrentUser) {
  if (!(await can(actor, 'awards.manage'))) throw forbidden();
}

const nameOf = (v: unknown) => {
  const r = cleanName(v);
  if ('error' in r) throw fieldError({ name: r.error === 'empty' ? 'Enter a name.' : r.error });
  if (r.name.length > 60) throw fieldError({ name: 'Use at most 60 characters.' });
  return r.name;
};
const textOf = (v: unknown, field: string, max: number): string | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw fieldError({ [field]: 'Invalid value.' });
  const t = v.normalize('NFC').replace(/\p{Cf}/gu, '').trim();
  if (/[\p{Cc}]/u.test(t.replace(/[\n\r\t]/g, ''))) throw fieldError({ [field]: 'Remove invalid characters.' });
  if (t.length > max) throw fieldError({ [field]: `Use at most ${max} characters.` });
  return t || null;
};
export const AWARD_KINDS = ['target', 'achievement', 'specialised'] as const;
export type AwardKind = (typeof AWARD_KINDS)[number];
export type MemberLevel = 'basic' | 'advanced' | Tier;
export { AWARD_CATEGORIES, CATEGORY_KIND, type AwardCategory };
const divisionOf = (v: unknown, category: AwardCategory): AwardDivision => {
  const d = v === undefined ? 'senior' : v;
  if (!AWARD_DIVISIONS.includes(d as AwardDivision)) throw fieldError({ category: 'Choose a valid section.' });
  if (!DIVISION_CATEGORIES[d as AwardDivision].includes(category)) throw fieldError({ category: 'This category is not used in that section.' });
  return d as AwardDivision;
};
const categoryOf = (v: unknown): AwardCategory => {
  if (!AWARD_CATEGORIES.includes(v as AwardCategory)) throw fieldError({ category: 'Choose a category.' });
  return v as AwardCategory;
};
const kindOf = (v: unknown): AwardKind => {
  if (!AWARD_KINDS.includes(v as AwardKind)) throw fieldError({ kind: 'Choose Target, Achievement or Specialised.' });
  return v as AwardKind;
};
const memberLevelOf = (v: unknown): MemberLevel | null => {
  if (v === undefined || v === null || v === '') return null;
  if (v !== 'basic' && v !== 'advanced' && !isTier(v)) throw fieldError({ level: 'Choose a valid level.' });
  return v;
};
/** 空 / 未填 = 任何非军官组别；否则必须是启用中、非军官的组别 */
async function sectionOf(tx: Tx, v: unknown): Promise<number | null> {
  if (v === undefined || v === null || v === '') return null;
  if (!isSmallId(v)) throw fieldError({ sectionId: 'Choose a valid section.' });
  const [s] = await tx.select({ id: sections.id, isActive: sections.isActive, systemKey: sections.systemKey }).from(sections).where(eq(sections.id, v));
  if (!s || !s.isActive) throw fieldError({ sectionId: 'Choose a valid section.' });
  if (s.systemKey === 'officer') throw fieldError({ sectionId: 'Awards cannot be given to officers.' });
  return s.id;
}
const notOfficer = or(isNull(sections.systemKey), ne(sections.systemKey, 'officer'));
const todayMY = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const dateOf = (v: unknown) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) {
    throw fieldError({ awardedOn: 'Enter a valid date.' });
  }
  if (v > todayMY()) throw fieldError({ awardedOn: 'The date cannot be in the future.' });
  if (v < '2000-01-01') throw fieldError({ awardedOn: 'Enter a valid date.' });
  return v;
};
function mapDup(err: unknown): never {
  const c = err as { cause?: { constraint?: string }; constraint?: string };
  if ((c.constraint ?? c.cause?.constraint) === 'awards_name_lower_uq') throw fieldError({ name: 'This name is already used.' });
  if ((c.constraint ?? c.cause?.constraint) === 'awards_single_target_uq') throw fieldError({ kind: 'There is already a Target Award.' });
  throw err;
}

// ─── 查看 ─────────────────────────────────────────────

/** 按名字 A–Z 排列（不分大小写） */
export async function listAwards() {
  const [list, counts] = await Promise.all([
    db.select({ a: awards, sectionName: sections.name }).from(awards).leftJoin(sections, eq(sections.id, awards.sectionId)).orderBy(sql`case when ${awards.category} = 'level' then ${awards.sortOrder} else 0 end`, sql`lower(${awards.name})`, asc(awards.id)),
    db
      .select({ awardId: memberAwards.awardId, level: memberAwards.level, n: sql<number>`count(*)::int` })
      .from(memberAwards)
      .where(isNull(memberAwards.revokedAt))
      .groupBy(memberAwards.awardId, memberAwards.level),
  ]);
  return list.map(({ a, sectionName }) => {
    const mine = counts.filter((c) => c.awardId === a.id);
    const n = (l: string | null) => mine.find((c) => c.level === l)?.n ?? 0;
    return {
      id: a.id, name: a.name, description: a.description, kind: a.kind as AwardKind, category: a.category as AwardCategory, isActive: a.isActive, officerVerified: ticksRequirements(a), tiered: a.tiered, division: a.division as AwardDivision,
      sectionId: a.sectionId, sectionName,
      given: mine.reduce((t, c) => t + c.n, 0), basic: n('basic'), advanced: n('advanced'), bronze: n('bronze'), silver: n('silver'), gold: n('gold'),
    };
  });
}

/** 得奖记录（新到旧）。收回的不显示；limit 防止一次拉太多 */
export async function listRecipients(limit = 200) {
  return db
    .select({
      id: memberAwards.id, awardId: memberAwards.awardId, awardName: awards.name, level: memberAwards.level,
      userId: users.id, fullName: users.fullName, sectionName: sections.name, rankName: ranks.name,
      awardedOn: memberAwards.awardedOn, note: memberAwards.note,
    })
    .from(memberAwards)
    .innerJoin(awards, eq(awards.id, memberAwards.awardId))
    .innerJoin(users, eq(users.id, memberAwards.userId))
    .leftJoin(sections, eq(sections.id, users.sectionId))
    .leftJoin(ranks, eq(ranks.id, users.rankId))
    .where(isNull(memberAwards.revokedAt))
    .orderBy(desc(memberAwards.awardedOn), desc(memberAwards.createdAt))
    .limit(limit);
}

/** 选人用：在职成员（不含 Superadmin） */
export async function listGiveCandidates() {
  return db
    .select({ id: users.id, fullName: users.fullName, sectionId: users.sectionId, sectionName: sections.name })
    .from(users)
    .innerJoin(sections, eq(sections.id, users.sectionId))
    .where(and(eq(users.status, 'active'), eq(users.accountType, 'member'), notOfficer))
    .orderBy(asc(users.fullName))
    .limit(1000);
}

/** 颁发页用：所有未收回的奖项记录（判断每位成员能不能拿某一级） */
export async function listAllHeld() {
  return db.select({ userId: memberAwards.userId, awardId: memberAwards.awardId, level: memberAwards.level, kind: awards.kind, awardedOn: memberAwards.awardedOn })
    .from(memberAwards).innerJoin(awards, eq(awards.id, memberAwards.awardId))
    .where(isNull(memberAwards.revokedAt));
}
export type HeldAll = Awaited<ReturnType<typeof listAllHeld>>[number];

/** 奖项可选的组别（不含军官） */
export async function listAwardSections() {
  return db.select({ id: sections.id, name: sections.name }).from(sections)
    .where(and(eq(sections.isActive, true), notOfficer)).orderBy(asc(sections.sortOrder), asc(sections.id));
}

/** 奖项详情页：奖项资料、得奖名单、还没得奖的合资格成员 */
export async function getAwardDetail(id: unknown) {
  if (!isSmallId(id)) throw new AppError('NOT_FOUND', 'Award not found.');
  const [row] = await db.select({ a: awards, sectionName: sections.name }).from(awards).leftJoin(sections, eq(sections.id, awards.sectionId)).where(eq(awards.id, id));
  if (!row) throw new AppError('NOT_FOUND', 'Award not found.');
  const giver = alias(users, 'giver');
  const [recipients, eligible, targetHolders] = await Promise.all([
    db.select({
      id: memberAwards.id, userId: users.id, fullName: users.fullName, sectionName: sections.name, rankName: ranks.name,
      level: memberAwards.level, awardedOn: memberAwards.awardedOn, note: memberAwards.note, awardedByName: giver.fullName,
    }).from(memberAwards)
      .innerJoin(users, eq(users.id, memberAwards.userId))
      .innerJoin(giver, eq(giver.id, memberAwards.awardedBy))
      .leftJoin(sections, eq(sections.id, users.sectionId))
      .leftJoin(ranks, eq(ranks.id, users.rankId))
      .where(and(eq(memberAwards.awardId, id), isNull(memberAwards.revokedAt)))
      .orderBy(desc(memberAwards.awardedOn), desc(memberAwards.createdAt)),
    db.select({ id: users.id, fullName: users.fullName, sectionName: sections.name, rankName: ranks.name }).from(users)
      .innerJoin(sections, eq(sections.id, users.sectionId))
      .leftJoin(ranks, eq(ranks.id, users.rankId))
      .where(and(eq(users.status, 'active'), eq(users.accountType, 'member'), notOfficer, row.a.sectionId ? eq(users.sectionId, row.a.sectionId) : undefined))
      .orderBy(asc(users.fullName)),
    db.select({ userId: memberAwards.userId }).from(memberAwards).innerJoin(awards, eq(awards.id, memberAwards.awardId))
      .where(and(eq(awards.kind, 'target'), isNull(memberAwards.revokedAt))),
  ]);
  const kind = row.a.kind as AwardKind;
  const has = (lv: string | null) => new Set(recipients.filter((r) => r.level === lv).map((r) => r.userId));
  const hasTarget = new Set(targetHolders.map((t) => t.userId));
  const stageDefs: { key: 'target' | 'basic' | 'advanced' | Tier; label: string; members: typeof eligible }[] =
    kind === 'target'
      ? [{ key: 'target', label: 'Not yet', members: eligible.filter((e) => !has(null).has(e.id)) }]
      : kind === 'specialised' && row.a.tiered
      // 分级专项奖：每一级各自独立，成员没拿过那一级就列出来
      ? TIERS.map((t) => ({ key: t, label: `Eligible for ${t[0].toUpperCase()}${t.slice(1)}`, members: eligible.filter((e) => !has(t).has(e.id)) }))
      : kind === 'specialised'
      // 专项奖没有级别，可以重复颁发：所有合资格成员都列出来（key 借用 'target'，只代表「没有级别」）
      ? [{ key: 'target', label: 'Eligible members', members: eligible }]
      : [
          { key: 'basic', label: 'Working on Basic', members: eligible.filter((e) => hasTarget.has(e.id) && !has('basic').has(e.id)) },
          { key: 'advanced', label: 'Working on Advanced', members: eligible.filter((e) => has('basic').has(e.id) && !has('advanced').has(e.id)) },
        ];
  return {
    award: { id: row.a.id, name: row.a.name, description: row.a.description, kind, category: row.a.category as AwardCategory, officerVerified: ticksRequirements(row.a), tiered: row.a.tiered, division: row.a.division as AwardDivision, isActive: row.a.isActive, sectionName: row.sectionName },
    recipients,
    stages: stageDefs.map((s) => ({ key: s.key, label: s.label, count: s.members.length, members: s.members })),
    eligibleCount: eligible.length,
    earnedCount: new Set(recipients.map((r) => r.userId)).size,
    earnedByLevel: { basic: has('basic').size, advanced: has('advanced').size, bronze: has('bronze').size, silver: has('silver').size, gold: has('gold').size },
  };
}
export type AwardDetail = Awaited<ReturnType<typeof getAwardDetail>>;

export type AwardList = Awaited<ReturnType<typeof listAwards>>;
export type AwardRecipient = Awaited<ReturnType<typeof listRecipients>>[number];
export type GiveCandidate = Awaited<ReturnType<typeof listGiveCandidates>>[number];

// ─── 奖项清单 ─────────────────────────────────────────

async function loadAward(tx: Tx, id: unknown, lock = false) {
  if (!isSmallId(id)) throw new AppError('NOT_FOUND', 'Award not found.');
  const q = tx.select().from(awards).where(eq(awards.id, id));
  const [a] = lock ? await q.for('update') : await q;
  if (!a) throw new AppError('NOT_FOUND', 'Award not found.');
  return a;
}
async function assertUniqueName(tx: Tx, name: string, exceptId?: number) {
  const [dup] = await tx.select({ id: awards.id }).from(awards).where(and(sql`lower(${awards.name}) = lower(${name})`, exceptId ? ne(awards.id, exceptId) : undefined));
  if (dup) throw fieldError({ name: 'This name is already used.' });
}

export async function createAward(actor: CurrentUser, input: { name: unknown; description?: unknown; category?: unknown; kind?: unknown; sectionId?: unknown; officerVerified?: unknown; tiered?: unknown; division?: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  const name = nameOf(input.name);
  const category = categoryOf(input.category);
  const division = divisionOf(input.division, category);
  const kind = kindFor(category, input.kind);
  const description = textOf(input.description, 'description', 300);
  try {
    return await db.transaction(async (tx) => {
      await assertUniqueName(tx, name);
      const sectionId = await sectionOf(tx, input.sectionId);
      const [{ m }] = await tx.select({ m: sql<number>`coalesce(max(${awards.sortOrder}), -1)::int` }).from(awards);
      const [row] = await tx.insert(awards).values({ name, description, kind, category, sectionId, officerVerified: kind === 'target' || (kind === 'achievement' && input.officerVerified === true), tiered: kind === 'specialised' && input.tiered === true, division, sortOrder: m + 1 }).returning();
      await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_CREATED', entityType: 'awards', entityId: String(row.id), after: auditSnapshot(row, ['name', 'description', 'kind', 'category', 'sectionId', 'isActive']) });
      return { id: row.id };
    });
  } catch (err) {
    mapDup(err);
  }
}

/** 改名 / 改说明 / 停用 / 启用 */
export async function updateAward(actor: CurrentUser, id: unknown, input: { name?: unknown; description?: unknown; category?: unknown; kind?: unknown; sectionId?: unknown; officerVerified?: unknown; tiered?: unknown; isActive?: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  try {
    return await db.transaction(async (tx) => {
      const before = await loadAward(tx, id, true);
      const name = input.name === undefined ? before.name : nameOf(input.name);
      const description = input.description === undefined ? before.description : textOf(input.description, 'description', 300);
      const category = input.category === undefined ? (before.category as AwardCategory) : categoryOf(input.category);
      divisionOf(before.division, category);
      const kind = kindFor(category, input.kind === undefined ? before.kind : input.kind);
      if (kind !== before.kind) {
        const [used] = await tx.select({ id: memberAwards.id }).from(memberAwards).where(eq(memberAwards.awardId, before.id)).limit(1);
        if (used) throw fieldError({ category: 'The category cannot move to a different type after the award has been given.' });
      }
      const sectionId = input.sectionId === undefined ? before.sectionId : await sectionOf(tx, input.sectionId);
      const officerVerified = kind === 'target' ? true : kind === 'specialised' ? false : input.officerVerified === undefined ? before.officerVerified : input.officerVerified === true;
      const tiered = kind !== 'specialised' ? false : input.tiered === undefined ? before.tiered : input.tiered === true;
      if (tiered !== before.tiered) {
        const [used] = await tx.select({ id: memberAwards.id }).from(memberAwards).where(eq(memberAwards.awardId, before.id)).limit(1);
        if (used) throw fieldError({ tiered: 'Levels cannot change after the award has been given.' });
      }
      if (input.isActive !== undefined && typeof input.isActive !== 'boolean') throw new AppError('VALIDATION', 'Invalid value.');
      const isActive = input.isActive === undefined ? before.isActive : input.isActive;
      if (name === before.name && description === before.description && kind === before.kind && category === before.category && sectionId === before.sectionId && officerVerified === before.officerVerified && tiered === before.tiered && isActive === before.isActive) throw new AppError('VALIDATION', 'Nothing has changed.');
      if (name !== before.name) await assertUniqueName(tx, name, before.id);
      const [row] = await tx.update(awards).set({ name, description, kind, category, sectionId, officerVerified, tiered, isActive, updatedAt: new Date() }).where(eq(awards.id, before.id)).returning();
      await writeAudit(tx, { actorId: actor.id, meta }, {
        action: isActive !== before.isActive ? (isActive ? 'AWARD_ACTIVATED' : 'AWARD_DEACTIVATED') : 'AWARD_UPDATED',
        entityType: 'awards', entityId: String(row.id),
        before: auditSnapshot(before, ['name', 'description', 'kind', 'category', 'sectionId', 'officerVerified', 'isActive']), after: auditSnapshot(row, ['name', 'description', 'kind', 'category', 'sectionId', 'officerVerified', 'isActive']),
      });
    });
  } catch (err) {
    mapDup(err);
  }
}

// ─── 颁发 / 收回 ──────────────────────────────────────

/** 把一个奖项颁给一位或多位成员（同一人同一奖项同一天不重复） */
export async function giveAward(actor: CurrentUser, input: { awardId: unknown; userIds: unknown; awardedOn: unknown; note?: unknown; level?: unknown }, meta: RequestMeta, outerTx?: Tx) {
  await assertManager(actor);
  const awardedOn = dateOf(input.awardedOn);
  const note = textOf(input.note, 'note', 300);
  if (!Array.isArray(input.userIds) || input.userIds.length === 0) throw fieldError({ userIds: 'Select at least one member.' });
  if (input.userIds.length > 100) throw fieldError({ userIds: 'Select at most 100 members at a time.' });
  const userIds: string[] = [...new Set<unknown>(input.userIds)].filter(isUuid);
  if (userIds.length !== new Set(input.userIds).size) throw fieldError({ userIds: 'Select valid members.' });
  const lvl = memberLevelOf(input.level);
  const run = async (tx: Tx) => {
    const award = await loadAward(tx, input.awardId, true);
    if (!award.isActive) throw fieldError({ awardId: 'This award is inactive.' });
    const kind = award.kind as AwardKind;
    // 成就奖有 basic / advanced 两级；分级专项奖有 bronze / silver / gold 三级；其余没有级别
    const tiered = kind === 'specialised' && award.tiered;
    if (kind === 'achievement' && lvl !== 'basic' && lvl !== 'advanced') throw fieldError({ level: 'Choose Basic or Advanced.' });
    if (tiered && !isTier(lvl)) throw fieldError({ level: 'Choose Bronze, Silver or Gold.' });
    const level: MemberLevel | null = kind === 'achievement' || tiered ? lvl : null;

    const found = await tx.select({ id: users.id, fullName: users.fullName, sectionId: users.sectionId }).from(users)
      .innerJoin(sections, eq(sections.id, users.sectionId))
      .where(and(inArray(users.id, userIds), eq(users.status, 'active'), eq(users.accountType, 'member'), notOfficer));
    if (found.length !== userIds.length) throw fieldError({ userIds: 'Only active non-officer members can receive awards.' });
    if (award.sectionId !== null && found.some((f) => f.sectionId !== award.sectionId)) throw fieldError({ userIds: 'Only members of the award\'s section can receive it.' });
    const nameOf = (ids: string[]) => found.filter((f) => ids.includes(f.id)).map((f) => f.fullName).join(', ');

    // 该成员已拥有（未收回）的奖项
    const held = await tx.select({ userId: memberAwards.userId, awardId: memberAwards.awardId, level: memberAwards.level, kind: awards.kind, awardedOn: memberAwards.awardedOn })
      .from(memberAwards).innerJoin(awards, eq(awards.id, memberAwards.awardId))
      .where(and(inArray(memberAwards.userId, userIds), isNull(memberAwards.revokedAt)));

    if (kind === 'achievement') {
      // 1) 必须先拿到 Target Award
      const hasTarget = new Set(held.filter((h) => h.kind === 'target').map((h) => h.userId));
      const noTarget = userIds.filter((u) => !hasTarget.has(u));
      if (noTarget.length) throw fieldError({ userIds: `Target Award first: ${nameOf(noTarget)}.` });
      // 2) Advanced 必须先有同一个奖的 Basic
      if (level === 'advanced') {
        const hasBasic = new Set(held.filter((h) => h.awardId === award.id && h.level === 'basic').map((h) => h.userId));
        const noBasic = userIds.filter((u) => !hasBasic.has(u));
        if (noBasic.length) throw fieldError({ userIds: `Basic level first: ${nameOf(noBasic)}.` });
      }
    }
    // 军官勾选制的奖项：设了达标条件的话，成员必须已经完成这一级的全部条件
    if (ticksRequirements(award) && (kind !== 'specialised' || !tiered)) {
      const reqLevel = kind === 'target' || kind === 'specialised' ? 'target' : level!;
      const reqs = await tx.select({ id: awardRequirements.id }).from(awardRequirements).where(and(eq(awardRequirements.awardId, award.id), eq(awardRequirements.level, reqLevel), eq(awardRequirements.isActive, true)));
      if (reqs.length) {
        const done = await tx.select({ userId: memberRequirementProgress.userId, requirementId: memberRequirementProgress.requirementId }).from(memberRequirementProgress)
          .where(and(inArray(memberRequirementProgress.userId, userIds), inArray(memberRequirementProgress.requirementId, reqs.map((q) => q.id)), eq(memberRequirementProgress.done, true)));
        const count = new Map<string, number>();
        for (const d of done) count.set(d.userId, (count.get(d.userId) ?? 0) + 1);
        const incomplete = userIds.filter((u) => (count.get(u) ?? 0) < reqs.length);
        if (incomplete.length) throw fieldError({ userIds: `Requirements not complete: ${nameOf(incomplete)}.` });
      }
    }
    // President's Award：必须先拿到手册规定的其他奖项（和年龄、军阶、服务年限）
    if (isPresidentsAward(award.name)) {
      const profiles = await tx.select({ id: users.id, dob: users.dateOfBirth, joined: users.joinDate, rankName: ranks.name }).from(users)
        .leftJoin(ranks, eq(ranks.id, users.rankId)).where(inArray(users.id, userIds));
      const heldAll = await tx.select({ userId: memberAwards.userId, name: awards.name, category: awards.category, level: memberAwards.level })
        .from(memberAwards).innerJoin(awards, eq(awards.id, memberAwards.awardId))
        .where(and(inArray(memberAwards.userId, userIds), isNull(memberAwards.revokedAt)));
      const unready = profiles.map((p) => ({ p, gaps: presidentGaps({ dateOfBirth: p.dob, joinDate: p.joined, rankName: p.rankName, awardedOn, held: heldAll.filter((h) => h.userId === p.id) }) })).filter((x) => x.gaps.length);
      if (unready.length) throw fieldError({ userIds: unready.map((x) => `${nameOf([x.p.id])}: ${x.gaps.join('; ')}`).join(' | ') });
    }
    // 目标奖和成就奖的同一级别只能拿一次；专项奖同一天不重复
    const dup = held.filter((h) => h.awardId === award.id && (kind === 'specialised' && !tiered ? h.awardedOn === awardedOn : h.level === level)).map((h) => h.userId);
    const taken = new Set(dup);
    const fresh = userIds.filter((u) => !taken.has(u));
    if (fresh.length === 0) throw new AppError('CONFLICT', kind === 'specialised' && !tiered ? 'They already have this award on that date.' : 'They already have this award.');
    const rows = await tx.insert(memberAwards).values(fresh.map((userId) => ({ awardId: award.id, userId, awardedOn, level, note, awardedBy: actor.id }))).returning();
    await writeAudit(tx, { actorId: actor.id, meta }, rows.map((r) => ({
      action: 'AWARD_GIVEN', entityType: 'member_awards', entityId: r.id,
      after: auditSnapshot(r, ['awardId', 'userId', 'awardedOn', 'level', 'note']),
    })));
    return { given: rows.length, skipped: userIds.length - rows.length, ids: rows.map((r) => r.id) };
  };
  return outerTx ? run(outerTx) : db.transaction(run);
}

export async function revokeAward(actor: CurrentUser, id: unknown, input: { reason: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  if (!isUuid(id)) throw new AppError('NOT_FOUND', 'Award record not found.');
  const reason = textOf(input.reason, 'reason', 300);
  if (!reason) throw fieldError({ reason: 'Enter a reason.' });
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(memberAwards).where(eq(memberAwards.id, id)).for('update');
    if (!before) throw new AppError('NOT_FOUND', 'Award record not found.');
    if (before.revokedAt) throw new AppError('CONFLICT', 'This award was already revoked.');
    // 不能抽走别人依赖的前置：Basic -> Advanced，Target -> 其他成就奖
    const [award] = await tx.select({ kind: awards.kind }).from(awards).where(eq(awards.id, before.awardId));
    if (award?.kind === 'achievement' && before.level === 'basic') {
      const [adv] = await tx.select({ id: memberAwards.id }).from(memberAwards).where(and(eq(memberAwards.userId, before.userId), eq(memberAwards.awardId, before.awardId), eq(memberAwards.level, 'advanced'), isNull(memberAwards.revokedAt))).limit(1);
      if (adv) throw new AppError('CONFLICT', 'Revoke the Advanced level first.');
    }
    if (award?.kind === 'target') {
      const [dep] = await tx.select({ id: memberAwards.id }).from(memberAwards).innerJoin(awards, eq(awards.id, memberAwards.awardId)).where(and(eq(memberAwards.userId, before.userId), eq(awards.kind, 'achievement'), isNull(memberAwards.revokedAt))).limit(1);
      if (dep) throw new AppError('CONFLICT', 'Revoke this member\'s achievement awards first.');
    }
    const [row] = await tx.update(memberAwards)
      .set({ revokedAt: new Date(), revokedBy: actor.id, revokeReason: reason, updatedAt: new Date() })
      .where(eq(memberAwards.id, id)).returning();
    await writeAudit(tx, { actorId: actor.id, meta }, {
      action: 'AWARD_REVOKED', entityType: 'member_awards', entityId: id, reason,
      before: auditSnapshot(before, ['awardId', 'userId', 'awardedOn', 'level', 'note']), after: auditSnapshot(row, ['revokedAt', 'revokedBy']),
    });
  });
}
