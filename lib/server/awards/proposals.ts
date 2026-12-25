import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { isTier } from '@/lib/awards/tiers';
import { isFoundersAward, ticksRequirements } from '@/lib/awards/founder';
import { isPresidentsAward, presidentChecklist, presidentGaps } from '@/lib/awards/president';
import { CERTIFICATE_MAX_BYTES, CERTIFICATE_SIZE_ERROR, CERTIFICATE_TYPE_ERROR } from '@/lib/awards/certificate';
import { db } from '@/lib/db/client';
import { awardProposalCertificates, awardProposals, awardRequirements, awards, memberAwards, memberRequirementProgress, ranks, sections, users } from '@/lib/db/schema';
import type { CurrentUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { auditSnapshot, writeAudit } from '@/lib/server/audit';
import { AppError, forbidden } from '@/lib/server/errors';
import type { RequestMeta } from '@/lib/server/request';
import { giveAward } from '@/lib/server/awards/service';

/*
 * 奖项申请（只限成就奖，不含 Target）：
 * - Senior 自己申请：先申请 Basic；拿到 Basic 之后才能申请 Advanced；必须先有 Target Award
 * - 申请时要勾选该级别的全部达标条件，可以附上一张证书（PNG，选填），审批的军官能查看
 * - 军官（awards.manage）批准 → 同一个事务里写入 member_awards；或拒绝（要写原因）
 * - 申请人可在审批前取消；记录不删除
 */

const isSmallId = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 32767;
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const fieldError = (fields: Record<string, string>) => new AppError('VALIDATION', 'Please fix the highlighted fields.', fields);
const todayMY = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
type Lv = 'basic' | 'advanced' | 'target' | 'bronze' | 'silver' | 'gold';
const levelOf = (v: unknown): Lv => {
  if (v !== 'basic' && v !== 'advanced' && v !== 'target' && !isTier(v)) throw fieldError({ level: 'Choose a valid level.' });
  return v;
};
/** Target Award 只有 target 一级；成就奖只有 basic / advanced */
const assertLevelFits = (kind: string, level: Lv, tiered = false) => {
  // Target 和普通 Specialised 没有级别：条件统一存在 'target' 下；分级专项奖用 bronze / silver / gold
  const ok = kind === 'achievement' ? level === 'basic' || level === 'advanced' : kind === 'specialised' && tiered ? isTier(level) : level === 'target';
  if (!ok) throw new AppError('VALIDATION', 'Invalid level for this award.');
};
const textOf = (v: unknown, field: string, max: number, required = false): string | null => {
  if (v === undefined || v === null || v === '') {
    if (required) throw fieldError({ [field]: 'This is required.' });
    return null;
  }
  if (typeof v !== 'string') throw fieldError({ [field]: 'Invalid value.' });
  const t = v.normalize('NFC').replace(/\p{Cf}/gu, '').trim();
  if (/[\p{Cc}]/u.test(t.replace(/[\n\r\t]/g, ''))) throw fieldError({ [field]: 'Remove invalid characters.' });
  if (t.length > max) throw fieldError({ [field]: `Use at most ${max} characters.` });
  if (required && !t) throw fieldError({ [field]: 'This is required.' });
  return t || null;
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** 证书：选填；只收 PNG（看档案开头的内容，不相信档名或浏览器报的类型） */
async function certificateOf(v: unknown): Promise<Buffer | null> {
  if (v === undefined || v === null) return null;
  if (!(v instanceof Blob)) throw fieldError({ certificate: CERTIFICATE_TYPE_ERROR });
  if (v.size > CERTIFICATE_MAX_BYTES) throw fieldError({ certificate: CERTIFICATE_SIZE_ERROR });
  const data = Buffer.from(await v.arrayBuffer());
  if (!data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw fieldError({ certificate: CERTIFICATE_TYPE_ERROR });
  return data;
}

/** 申请人本人或可以管理奖项的军官才拿得到；其他情况回 null */
export async function getProposalCertificate(actor: CurrentUser, id: unknown): Promise<Buffer | null> {
  if (!isUuid(id)) return null;
  const [row] = await db.select({ userId: awardProposals.userId, data: awardProposalCertificates.data }).from(awardProposalCertificates)
    .innerJoin(awardProposals, eq(awardProposals.id, awardProposalCertificates.proposalId)).where(eq(awardProposalCertificates.proposalId, id));
  if (!row || (row.userId !== actor.id && !(await can(actor, 'awards.manage')))) return null;
  return row.data;
}

async function assertManager(actor: CurrentUser) {
  if (!(await can(actor, 'awards.manage'))) throw forbidden();
}

/** 只有 Senior 组别的在职成员可以申请 */
export async function isSenior(userId: string) {
  const [u] = await db.select({ name: sections.name, status: users.status, accountType: users.accountType }).from(users)
    .leftJoin(sections, eq(sections.id, users.sectionId)).where(eq(users.id, userId));
  return !!u && u.status === 'active' && u.accountType === 'member' && u.name?.trim().toLowerCase() === 'senior';
}

/** 奖项页可见的组别：Senior 成员只看 Senior，Junior / Pre-Junior 成员只看 Junior；管理者、军官和其他账号两边都能看 */
export async function awardDivision(userId: string, both: boolean): Promise<'senior' | 'junior' | 'both'> {
  if (both) return 'both';
  const [u] = await db.select({ name: sections.name, status: users.status, accountType: users.accountType, systemKey: sections.systemKey }).from(users)
    .leftJoin(sections, eq(sections.id, users.sectionId)).where(eq(users.id, userId));
  if (!u || u.accountType !== 'member' || u.systemKey === 'officer') return 'both';
  return u.name?.trim().toLowerCase() === 'senior' ? 'senior' : 'junior';
}

/** President's Award：成员的资料 + 目前拥有的奖项（用来逐项检查） */
async function presidentInput(tx: Pick<typeof db, 'select'>, userId: string, awardedOn: string) {
  const [p] = await tx.select({ dob: users.dateOfBirth, joined: users.joinDate, rankName: ranks.name }).from(users).leftJoin(ranks, eq(ranks.id, users.rankId)).where(eq(users.id, userId));
  const heldAll = await tx.select({ name: awards.name, category: awards.category, level: memberAwards.level }).from(memberAwards)
    .innerJoin(awards, eq(awards.id, memberAwards.awardId)).where(and(eq(memberAwards.userId, userId), isNull(memberAwards.revokedAt)));
  return { dateOfBirth: p?.dob ?? null, joinDate: p?.joined ?? null, rankName: p?.rankName ?? null, awardedOn, held: heldAll };
}

/** 轮到当前用户审批的申请数：Superadmin（负责军官）看第一步，Captain 看第二步，其他人 0 */
export async function pendingProposalCount(actor: CurrentUser) {
  if (!actor.isSuperadmin && !actor.isCaptain) return 0;
  const stage = actor.isCaptain ? isNotNull(awardProposals.officerApprovedAt) : isNull(awardProposals.officerApprovedAt);
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(awardProposals).where(and(eq(awardProposals.status, 'pending'), stage));
  return r?.n ?? 0;
}

/** 当前成员能不能申请 President's Award；返回不能的原因（null = 可以） */
export async function presidentProposeBlock(userId: string, awardId: number): Promise<string | null> {
  const [held] = await db.select({ id: memberAwards.id }).from(memberAwards).where(and(eq(memberAwards.userId, userId), eq(memberAwards.awardId, awardId), isNull(memberAwards.revokedAt))).limit(1);
  if (held) return 'Already achieved';
  const [pend] = await db.select({ id: awardProposals.id }).from(awardProposals).where(and(eq(awardProposals.userId, userId), eq(awardProposals.awardId, awardId), eq(awardProposals.status, 'pending'))).limit(1);
  if (pend) return 'Proposal pending';
  const unmet = (await getPresidentChecklist(userId)).filter((c) => !c.ok).length;
  return unmet ? `${unmet} requirement(s) not met yet` : null;
}

/** Founder's Award：官方勾选的条件是否全部完成；返回不能申请的原因（null = 可以） */
export async function founderProposeBlock(userId: string, awardId: number): Promise<string | null> {
  const [held] = await db.select({ id: memberAwards.id }).from(memberAwards).where(and(eq(memberAwards.userId, userId), eq(memberAwards.awardId, awardId), isNull(memberAwards.revokedAt))).limit(1);
  if (held) return 'Already achieved';
  const [pend] = await db.select({ id: awardProposals.id }).from(awardProposals).where(and(eq(awardProposals.userId, userId), eq(awardProposals.awardId, awardId), eq(awardProposals.status, 'pending'))).limit(1);
  if (pend) return 'Proposal pending';
  const reqs = await db.select({ id: awardRequirements.id }).from(awardRequirements).where(and(eq(awardRequirements.awardId, awardId), eq(awardRequirements.level, 'target'), eq(awardRequirements.isActive, true)));
  if (!reqs.length) return 'No requirements set yet';
  const done = await db.select({ requirementId: memberRequirementProgress.requirementId }).from(memberRequirementProgress)
    .where(and(eq(memberRequirementProgress.userId, userId), eq(memberRequirementProgress.done, true), inArray(memberRequirementProgress.requirementId, reqs.map((r) => r.id))));
  const unmet = reqs.length - done.length;
  return unmet > 0 ? `${unmet} requirement(s) not ticked by an officer yet` : null;
}

/**
 * 给成员的提醒（不存数据库，每次按现状算出来，条件变了就自动消失）：
 * - President's Award：全部条件达标 → 可以申请
 * - 军官勾选制的奖项（含 Target）：某一级条件全部被勾完 → 等军官颁发
 */
export async function listReadyNotices(userId: string) {
  if (!(await isSenior(userId))) return [];
  const [allAwards, held, reqs, done, pending] = await Promise.all([
    db.select().from(awards).where(eq(awards.isActive, true)),
    db.select({ awardId: memberAwards.awardId, level: memberAwards.level }).from(memberAwards).where(and(eq(memberAwards.userId, userId), isNull(memberAwards.revokedAt))),
    db.select({ id: awardRequirements.id, awardId: awardRequirements.awardId, level: awardRequirements.level }).from(awardRequirements).where(eq(awardRequirements.isActive, true)),
    db.select({ requirementId: memberRequirementProgress.requirementId }).from(memberRequirementProgress).where(and(eq(memberRequirementProgress.userId, userId), eq(memberRequirementProgress.done, true))),
    db.select({ awardId: awardProposals.awardId, level: awardProposals.level, name: awards.name, createdAt: awardProposals.createdAt, officerApprovedAt: awardProposals.officerApprovedAt }).from(awardProposals).innerJoin(awards, eq(awards.id, awardProposals.awardId)).where(and(eq(awardProposals.userId, userId), eq(awardProposals.status, 'pending'))).orderBy(desc(awardProposals.createdAt)),
  ]);
  const doneIds = new Set(done.map((d) => d.requirementId));
  const holds = (awardId: number, level: string | null) => held.some((h) => h.awardId === awardId && h.level === level);
  const notices: { key: string; href: string; text: string }[] = [];
  // 最近 7 天内被批准 / 拒绝的申请：告诉成员结果（不存数据库，过了 7 天自动消失）
  const decided = await db.select({ id: awardProposals.id, awardId: awardProposals.awardId, level: awardProposals.level, status: awardProposals.status, decisionNote: awardProposals.decisionNote, name: awards.name })
    .from(awardProposals).innerJoin(awards, eq(awards.id, awardProposals.awardId))
    .where(and(eq(awardProposals.userId, userId), inArray(awardProposals.status, ['approved', 'rejected']), gt(awardProposals.decidedAt, new Date(Date.now() - 7 * 86_400_000))))
    .orderBy(desc(awardProposals.decidedAt));
  for (const d of decided) {
    const lv = d.level === 'basic' ? ' (Basic)' : d.level === 'advanced' ? ' (Advanced)' : '';
    notices.push({
      key: `d${d.id}`, href: `/awards/${d.awardId}`,
      text: d.status === 'approved'
        ? `Congratulations! Your proposal for ${d.name}${lv} has been approved by your officer in charge and the Captain.`
        : `Your proposal for ${d.name}${lv} was not approved.${d.decisionNote ? ` Reason: ${d.decisionNote}` : ''}`,
    });
  }
  // 最近 7 天内新获得的奖项（军官颁发）：告诉成员已获得。通过申请批准的奖项上面已有祝贺提示，不重复
  const recent = await db.select({ id: memberAwards.id, awardId: memberAwards.awardId, level: memberAwards.level, name: awards.name })
    .from(memberAwards).innerJoin(awards, eq(awards.id, memberAwards.awardId))
    .where(and(eq(memberAwards.userId, userId), isNull(memberAwards.revokedAt), gt(memberAwards.createdAt, new Date(Date.now() - 7 * 86_400_000))))
    .orderBy(desc(memberAwards.createdAt));
  for (const r of recent) {
    if (decided.some((d) => d.status === 'approved' && d.awardId === r.awardId && d.level === r.level)) continue;
    const lv = r.level ? ` (${r.level.charAt(0).toUpperCase()}${r.level.slice(1)})` : '';
    notices.push({ key: `a${r.id}`, href: `/awards/${r.awardId}`, text: `Congratulations! You have achieved the ${r.name}${lv}.` });
  }
  // 已送出的申请：确认已经交给负责的军官和 Captain，等待批准
  for (const p of pending) {
    const lv = p.level === 'basic' ? ' (Basic)' : p.level === 'advanced' ? ' (Advanced)' : '';
    notices.push({ key: `s${p.awardId}${p.level}`, href: `/awards/${p.awardId}`, text: p.officerApprovedAt ? `Your proposal for ${p.name}${lv} has been approved by your officer in charge. It is now waiting for the Captain's final approval.` : `Your proposal for ${p.name}${lv} has been sent. It needs approval from your officer in charge first, then the Captain.` });
  }
  for (const a of allAwards) {
    if (isPresidentsAward(a.name)) {
      if (!held.some((h) => h.awardId === a.id) && !pending.some((p) => p.awardId === a.id) && (await presidentProposeBlock(userId, a.id)) === null)
        notices.push({ key: `p${a.id}`, href: `/awards/${a.id}`, text: `You meet every requirement for the ${a.name}. You can propose it now.` });
      continue;
    }
    if (isFoundersAward(a.name) && a.kind === 'specialised') {
      if (!held.some((h) => h.awardId === a.id) && !pending.some((p) => p.awardId === a.id) && a.isActive && (await founderProposeBlock(userId, a.id)) === null)
        notices.push({ key: `f${a.id}`, href: `/awards/${a.id}`, text: `An officer has ticked every requirement for the ${a.name}. You can propose it now.` });
      continue;
    }
    if (!a.officerVerified || a.kind === 'specialised') continue;
    const levels = a.kind === 'target' ? ['target'] : ['basic', 'advanced'];
    for (const lv of levels) {
      const list = reqs.filter((r) => r.awardId === a.id && r.level === lv);
      if (!list.length || !list.every((r) => doneIds.has(r.id))) continue;
      if (holds(a.id, lv === 'target' ? null : lv) || (lv === 'advanced' && !holds(a.id, 'basic'))) continue;
      notices.push({ key: `o${a.id}${lv}`, href: `/awards/${a.id}`, text: `All requirements for ${a.name}${lv === 'target' ? '' : ` (${lv === 'basic' ? 'Basic' : 'Advanced'})`} are complete. An officer can now give it to you.` });
    }
  }
  return notices;
}

/** 当前成员对 President's Award 的逐项检查结果（页面清单用） */
export async function getPresidentChecklist(userId: string) {
  return presidentChecklist(await presidentInput(db, userId, todayMY()));
}

// ─── 达标条件 ─────────────────────────────────────────

export async function listRequirements() {
  return db.select({ id: awardRequirements.id, awardId: awardRequirements.awardId, level: awardRequirements.level, text: awardRequirements.text, isActive: awardRequirements.isActive })
    .from(awardRequirements).orderBy(asc(awardRequirements.sortOrder), asc(awardRequirements.id));
}

export async function createRequirement(actor: CurrentUser, input: { awardId: unknown; level: unknown; text: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  const level = levelOf(input.level);
  const text = textOf(input.text, 'text', 200, true)!;
  if (!isSmallId(input.awardId)) throw new AppError('NOT_FOUND', 'Award not found.');
  const awardId = input.awardId;
  return db.transaction(async (tx) => {
    const [a] = await tx.select({ kind: awards.kind, tiered: awards.tiered }).from(awards).where(eq(awards.id, awardId));
    if (!a) throw new AppError('NOT_FOUND', 'Award not found.');
    assertLevelFits(a.kind, level, a.tiered);
    const existing = await tx.select({ id: awardRequirements.id }).from(awardRequirements).where(and(eq(awardRequirements.awardId, awardId), eq(awardRequirements.level, level)));
    if (existing.length >= 30) throw fieldError({ text: 'At most 30 requirements per level.' });
    const [row] = await tx.insert(awardRequirements).values({ awardId, level, text, sortOrder: existing.length }).returning();
    await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_REQUIREMENT_CREATED', entityType: 'award_requirements', entityId: String(row.id), after: auditSnapshot(row, ['awardId', 'level', 'text']) });
  });
}

export async function updateRequirement(actor: CurrentUser, id: unknown, input: { text?: unknown; isActive?: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  if (!isSmallId(id)) throw new AppError('NOT_FOUND', 'Requirement not found.');
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(awardRequirements).where(eq(awardRequirements.id, id)).for('update');
    if (!before) throw new AppError('NOT_FOUND', 'Requirement not found.');
    const text = input.text === undefined ? before.text : textOf(input.text, 'text', 200, true)!;
    if (input.isActive !== undefined && typeof input.isActive !== 'boolean') throw new AppError('VALIDATION', 'Invalid value.');
    const isActive = input.isActive === undefined ? before.isActive : input.isActive;
    if (text === before.text && isActive === before.isActive) throw new AppError('VALIDATION', 'Nothing has changed.');
    const [row] = await tx.update(awardRequirements).set({ text, isActive, updatedAt: new Date() }).where(eq(awardRequirements.id, id)).returning();
    await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_REQUIREMENT_UPDATED', entityType: 'award_requirements', entityId: String(id), before: auditSnapshot(before, ['text', 'isActive']), after: auditSnapshot(row, ['text', 'isActive']) });
  });
}

/** 勾选 / 取消勾选某成员完成了 Target Award 的某项条件（Captain / Superadmin / 获委派军官） */
export async function setRequirementDone(actor: CurrentUser, input: { userId: unknown; requirementId: unknown; done: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  if (!isUuid(input.userId) || !isSmallId(input.requirementId) || typeof input.done !== 'boolean') throw new AppError('VALIDATION', 'Invalid request.');
  const { userId, requirementId, done } = { userId: input.userId, requirementId: input.requirementId, done: input.done };
  return db.transaction(async (tx) => {
    const [req] = await tx.select({ id: awardRequirements.id, level: awardRequirements.level, isActive: awardRequirements.isActive, awardId: awardRequirements.awardId }).from(awardRequirements).where(eq(awardRequirements.id, requirementId));
    const [aw] = req ? await tx.select({ officerVerified: awards.officerVerified, kind: awards.kind, name: awards.name }).from(awards).where(eq(awards.id, req.awardId)) : [];
    if (!req || !aw || !ticksRequirements(aw) || !req.isActive) throw new AppError('NOT_FOUND', 'Requirement not found.');
    // Target Award 的条件只有 Captain / Superadmin 能勾选
    if (aw.kind === 'target' && !(actor.isCaptain || actor.isSuperadmin)) throw new AppError('FORBIDDEN', 'Only the Captain or Superadmin can tick Target Award requirements.');
    const [u] = await tx.select({ id: users.id, status: users.status, accountType: users.accountType, systemKey: sections.systemKey }).from(users).leftJoin(sections, eq(sections.id, users.sectionId)).where(eq(users.id, userId));
    if (!u || u.status !== 'active' || u.accountType !== 'member' || u.systemKey === 'officer') throw new AppError('VALIDATION', 'Only active non-officer members can complete requirements.');
    const [before] = await tx.select().from(memberRequirementProgress).where(and(eq(memberRequirementProgress.userId, userId), eq(memberRequirementProgress.requirementId, requirementId))).for('update');
    if ((before?.done ?? false) === done) return;
    await tx.insert(memberRequirementProgress).values({ userId, requirementId, done, updatedBy: actor.id })
      .onConflictDoUpdate({ target: [memberRequirementProgress.userId, memberRequirementProgress.requirementId], set: { done, updatedBy: actor.id, updatedAt: new Date() } });
    await writeAudit(tx, { actorId: actor.id, meta }, { action: done ? 'AWARD_REQUIREMENT_COMPLETED' : 'AWARD_REQUIREMENT_UNCOMPLETED', entityType: 'member_requirement_progress', entityId: `${userId}:${requirementId}`, after: { userId, requirementId, awardId: req.awardId, done } });
  });
}

// ─── 查看 ─────────────────────────────────────────────

/** 军官：待审批 + 最近处理过的；Senior：只有自己的 */
export async function listProposals(actor: CurrentUser, canManage: boolean) {
  const rows = await db
    .select({
      id: awardProposals.id, awardId: awardProposals.awardId, awardName: awards.name, userId: users.id, fullName: users.fullName,
      level: awardProposals.level, status: awardProposals.status, requirementIds: awardProposals.requirementIds, note: awardProposals.note,
      decisionNote: awardProposals.decisionNote, createdAt: awardProposals.createdAt, decidedAt: awardProposals.decidedAt, officerApprovedAt: awardProposals.officerApprovedAt,
      hasCertificate: sql<boolean>`${awardProposalCertificates.proposalId} is not null`,
    })
    .from(awardProposals)
    .leftJoin(awardProposalCertificates, eq(awardProposalCertificates.proposalId, awardProposals.id))
    .innerJoin(awards, eq(awards.id, awardProposals.awardId))
    .innerJoin(users, eq(users.id, awardProposals.userId))
    .where(canManage ? undefined : eq(awardProposals.userId, actor.id))
    .orderBy(desc(awardProposals.createdAt))
    .limit(100);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null, officerApprovedAt: r.officerApprovedAt?.toISOString() ?? null }));
}

/** 自己目前拥有的（未收回）奖项，页面用来决定能申请什么 */
export async function listOwnHeld(userId: string) {
  return db.select({ awardId: memberAwards.awardId, level: memberAwards.level, kind: awards.kind }).from(memberAwards)
    .innerJoin(awards, eq(awards.id, memberAwards.awardId))
    .where(and(eq(memberAwards.userId, userId), isNull(memberAwards.revokedAt)));
}

/** 已完成的条件：军官看全部；其他人只看自己的 */
export async function listProgress(actor: CurrentUser, canManage: boolean) {
  return db.select({ userId: memberRequirementProgress.userId, requirementId: memberRequirementProgress.requirementId }).from(memberRequirementProgress)
    .where(and(eq(memberRequirementProgress.done, true), canManage ? undefined : eq(memberRequirementProgress.userId, actor.id)));
}

export type ProposalRow = Awaited<ReturnType<typeof listProposals>>[number];
export type RequirementRow = Awaited<ReturnType<typeof listRequirements>>[number];
export type HeldRow = Awaited<ReturnType<typeof listOwnHeld>>[number];

// ─── 申请 / 审批 ──────────────────────────────────────

export async function proposeAward(actor: CurrentUser, input: { awardId: unknown; level: unknown; requirementIds: unknown; note?: unknown; certificate?: unknown }, meta: RequestMeta) {
  if (!(await isSenior(actor.id))) throw new AppError('FORBIDDEN', 'Only seniors can propose awards.');
  const level = levelOf(input.level);
  const note = textOf(input.note, 'note', 300);
  if (!isSmallId(input.awardId)) throw new AppError('NOT_FOUND', 'Award not found.');
  const awardId = input.awardId;
  const certificate = await certificateOf(input.certificate);
  const ticked = Array.isArray(input.requirementIds) ? [...new Set<unknown>(input.requirementIds)].filter(isSmallId) : [];
  return db.transaction(async (tx) => {
    const [award] = await tx.select().from(awards).where(eq(awards.id, awardId));
    if (!award) throw new AppError('NOT_FOUND', 'Award not found.');
    const founder = award.kind === 'specialised' && isFoundersAward(award.name);
    if (award.officerVerified) throw new AppError('VALIDATION', 'The requirements for this award are ticked off by officers.');
    const president = isPresidentsAward(award.name);
    if ((award.kind === 'specialised' && !president && !founder) || !award.isActive) throw new AppError('VALIDATION', 'This award cannot be proposed.');
    if (!president && !founder) assertLevelFits(award.kind, level);
    else if (level !== 'target') throw new AppError('VALIDATION', 'Invalid level for this award.');
    const [me] = await tx.select({ sectionId: users.sectionId }).from(users).where(eq(users.id, actor.id));
    if (award.sectionId !== null && award.sectionId !== me?.sectionId) throw new AppError('FORBIDDEN', 'This award is not open to your section.');

    const held = await tx.select({ awardId: memberAwards.awardId, level: memberAwards.level, kind: awards.kind }).from(memberAwards)
      .innerJoin(awards, eq(awards.id, memberAwards.awardId))
      .where(and(eq(memberAwards.userId, actor.id), isNull(memberAwards.revokedAt)));
    if (award.kind === 'achievement' && !held.some((h) => h.kind === 'target')) throw new AppError('CONFLICT', 'You must earn the Target Award first.');
    if (held.some((h) => h.awardId === awardId && (award.kind === 'target' || h.level === level))) throw new AppError('CONFLICT', award.kind === 'target' ? 'You already have the Target Award.' : `You already have this award at ${level} level.`);
    if (level === 'advanced' && !held.some((h) => h.awardId === awardId && h.level === 'basic')) throw new AppError('CONFLICT', 'You need the Basic level first.');

    if (president) {
      if (held.some((h) => h.awardId === awardId)) throw new AppError('CONFLICT', "You already have the President's Award.");
      const gaps = presidentGaps(await presidentInput(tx, actor.id, todayMY()));
      if (gaps.length) throw new AppError('VALIDATION', `Not eligible yet: ${gaps.join('; ')}`);
    }
    if (founder) {
      if (held.some((h) => h.awardId === awardId)) throw new AppError('CONFLICT', "You already have the Founder's Award.");
      const why = await founderProposeBlock(actor.id, awardId);
      if (why) throw new AppError('VALIDATION', `Not eligible yet: ${why}`);
    }
    // President's Award 的条件由系统自动检查（presidentGaps），不用成员勾选
    const reqs = president || founder ? [] : await tx.select({ id: awardRequirements.id }).from(awardRequirements)
      .where(and(eq(awardRequirements.awardId, awardId), eq(awardRequirements.level, level), eq(awardRequirements.isActive, true)));
    const missing = reqs.filter((q) => !ticked.includes(q.id));
    if (missing.length) throw fieldError({ requirementIds: 'Complete and tick every requirement before proposing.' });

    try {
      const [row] = await tx.insert(awardProposals).values({ awardId, userId: actor.id, level, requirementIds: reqs.map((q) => q.id), note }).returning();
      if (certificate) await tx.insert(awardProposalCertificates).values({ proposalId: row.id, data: certificate });
      await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_PROPOSED', entityType: 'award_proposals', entityId: row.id, after: auditSnapshot(row, ['awardId', 'userId', 'level', 'requirementIds', 'note']) });
    } catch (err) {
      const c = err as { cause?: { constraint?: string }; constraint?: string };
      if ((c.constraint ?? c.cause?.constraint) === 'award_proposals_pending_uq') throw new AppError('CONFLICT', 'You already have a pending proposal for this award.');
      throw err;
    }
  });
}

async function loadPending(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: unknown) {
  if (!isUuid(id)) throw new AppError('NOT_FOUND', 'Proposal not found.');
  const [p] = await tx.select().from(awardProposals).where(eq(awardProposals.id, id)).for('update');
  if (!p) throw new AppError('NOT_FOUND', 'Proposal not found.');
  if (p.status !== 'pending') throw new AppError('CONFLICT', 'This proposal has already been handled.');
  return p;
}

export async function cancelProposal(actor: CurrentUser, id: unknown, meta: RequestMeta) {
  return db.transaction(async (tx) => {
    const p = await loadPending(tx, id);
    if (p.userId !== actor.id) throw forbidden();
    await tx.update(awardProposals).set({ status: 'cancelled', decidedAt: new Date(), updatedAt: new Date() }).where(eq(awardProposals.id, p.id));
    await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_PROPOSAL_CANCELLED', entityType: 'award_proposals', entityId: p.id });
  });
}

/**
 * 两步批准：① 负责的军官（目前由 Superadmin 担任）先批准 → ② Captain 批准后才真正颁发。
 * 任何一步拒绝，申请即告结束；轮到谁，只有谁能操作。
 */
const stageActor = (actor: CurrentUser, officerDone: boolean) => {
  if (officerDone ? !actor.isCaptain : !actor.isSuperadmin) throw new AppError('FORBIDDEN', officerDone ? 'Only the Captain can give the final approval.' : 'The officer in charge must approve this proposal first.');
};

export async function approveProposal(actor: CurrentUser, id: unknown, input: { note?: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  const decisionNote = textOf(input.note, 'note', 300);
  return db.transaction(async (tx) => {
    const p = await loadPending(tx, id);
    stageActor(actor, !!p.officerApprovedAt);
    if (!p.officerApprovedAt) {
      await tx.update(awardProposals).set({ officerApprovedBy: actor.id, officerApprovedAt: new Date(), updatedAt: new Date() }).where(eq(awardProposals.id, p.id));
      await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_PROPOSAL_OFFICER_APPROVED', entityType: 'award_proposals', entityId: p.id });
      return;
    }
    const res = await giveAward(actor, { awardId: p.awardId, userIds: [p.userId], awardedOn: todayMY(), note: p.note, level: p.level === 'target' ? undefined : p.level }, meta, tx);
    await tx.update(awardProposals)
      .set({ status: 'approved', decidedBy: actor.id, decidedAt: new Date(), decisionNote, memberAwardId: res.ids[0] ?? null, updatedAt: new Date() })
      .where(eq(awardProposals.id, p.id));
    await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_PROPOSAL_APPROVED', entityType: 'award_proposals', entityId: p.id, after: { memberAwardId: res.ids[0] ?? null } });
  });
}

export async function rejectProposal(actor: CurrentUser, id: unknown, input: { reason: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  const reason = textOf(input.reason, 'reason', 300, true)!;
  return db.transaction(async (tx) => {
    const p = await loadPending(tx, id);
    stageActor(actor, !!p.officerApprovedAt);
    await tx.update(awardProposals)
      .set({ status: 'rejected', decidedBy: actor.id, decidedAt: new Date(), decisionNote: reason, updatedAt: new Date() })
      .where(eq(awardProposals.id, p.id));
    await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_PROPOSAL_REJECTED', entityType: 'award_proposals', entityId: p.id, reason });
  });
}
