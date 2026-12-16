import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { awardProposals, awardRequirements, awards, memberAwards, memberRequirementProgress, sections, users } from '@/lib/db/schema';
import type { CurrentUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { auditSnapshot, writeAudit } from '@/lib/server/audit';
import { AppError, forbidden } from '@/lib/server/errors';
import type { RequestMeta } from '@/lib/server/request';
import { giveAward } from '@/lib/server/awards/service';

/*
 * 奖项申请（只限成就奖，不含 Target）：
 * - Senior 自己申请：先申请 Basic；拿到 Basic 之后才能申请 Advanced；必须先有 Target Award
 * - 申请时要勾选该级别的全部达标条件（证明文件以后再做）
 * - 军官（awards.manage）批准 → 同一个事务里写入 member_awards；或拒绝（要写原因）
 * - 申请人可在审批前取消；记录不删除
 */

const isSmallId = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 32767;
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const fieldError = (fields: Record<string, string>) => new AppError('VALIDATION', 'Please fix the highlighted fields.', fields);
const todayMY = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
type Lv = 'basic' | 'advanced' | 'target';
const levelOf = (v: unknown): Lv => {
  if (v !== 'basic' && v !== 'advanced' && v !== 'target') throw fieldError({ level: 'Choose Basic or Advanced.' });
  return v;
};
/** Target Award 只有 target 一级；成就奖只有 basic / advanced */
const assertLevelFits = (kind: string, level: Lv) => {
  if ((kind === 'target') !== (level === 'target')) throw new AppError('VALIDATION', 'Invalid level for this award.');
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

async function assertManager(actor: CurrentUser) {
  if (!(await can(actor, 'awards.manage'))) throw forbidden();
}

/** 只有 Senior 组别的在职成员可以申请 */
export async function isSenior(userId: string) {
  const [u] = await db.select({ name: sections.name, status: users.status, accountType: users.accountType }).from(users)
    .leftJoin(sections, eq(sections.id, users.sectionId)).where(eq(users.id, userId));
  return !!u && u.status === 'active' && u.accountType === 'member' && u.name?.trim().toLowerCase() === 'senior';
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
    const [a] = await tx.select({ kind: awards.kind }).from(awards).where(eq(awards.id, awardId));
    if (!a) throw new AppError('NOT_FOUND', 'Award not found.');
    if (a.kind === 'specialised') throw new AppError('VALIDATION', 'Specialised awards have no requirements.');
    assertLevelFits(a.kind, level);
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
    const [aw] = req ? await tx.select({ officerVerified: awards.officerVerified, kind: awards.kind }).from(awards).where(eq(awards.id, req.awardId)) : [];
    if (!req || !aw?.officerVerified || !req.isActive) throw new AppError('NOT_FOUND', 'Requirement not found.');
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
      decisionNote: awardProposals.decisionNote, createdAt: awardProposals.createdAt, decidedAt: awardProposals.decidedAt,
    })
    .from(awardProposals)
    .innerJoin(awards, eq(awards.id, awardProposals.awardId))
    .innerJoin(users, eq(users.id, awardProposals.userId))
    .where(canManage ? undefined : eq(awardProposals.userId, actor.id))
    .orderBy(desc(awardProposals.createdAt))
    .limit(100);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null }));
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

export async function proposeAward(actor: CurrentUser, input: { awardId: unknown; level: unknown; requirementIds: unknown; note?: unknown }, meta: RequestMeta) {
  if (!(await isSenior(actor.id))) throw new AppError('FORBIDDEN', 'Only seniors can propose awards.');
  const level = levelOf(input.level);
  const note = textOf(input.note, 'note', 300);
  if (!isSmallId(input.awardId)) throw new AppError('NOT_FOUND', 'Award not found.');
  const awardId = input.awardId;
  const ticked = Array.isArray(input.requirementIds) ? [...new Set<unknown>(input.requirementIds)].filter(isSmallId) : [];
  return db.transaction(async (tx) => {
    const [award] = await tx.select().from(awards).where(eq(awards.id, awardId));
    if (!award) throw new AppError('NOT_FOUND', 'Award not found.');
    if (award.officerVerified) throw new AppError('VALIDATION', 'The requirements for this award are ticked off by officers.');
    if (award.kind === 'specialised' || !award.isActive) throw new AppError('VALIDATION', 'This award cannot be proposed.');
    assertLevelFits(award.kind, level);
    const [me] = await tx.select({ sectionId: users.sectionId }).from(users).where(eq(users.id, actor.id));
    if (award.sectionId !== null && award.sectionId !== me?.sectionId) throw new AppError('FORBIDDEN', 'This award is not open to your section.');

    const held = await tx.select({ awardId: memberAwards.awardId, level: memberAwards.level, kind: awards.kind }).from(memberAwards)
      .innerJoin(awards, eq(awards.id, memberAwards.awardId))
      .where(and(eq(memberAwards.userId, actor.id), isNull(memberAwards.revokedAt)));
    if (award.kind === 'achievement' && !held.some((h) => h.kind === 'target')) throw new AppError('CONFLICT', 'You must earn the Target Award first.');
    if (held.some((h) => h.awardId === awardId && (award.kind === 'target' || h.level === level))) throw new AppError('CONFLICT', award.kind === 'target' ? 'You already have the Target Award.' : `You already have this award at ${level} level.`);
    if (level === 'advanced' && !held.some((h) => h.awardId === awardId && h.level === 'basic')) throw new AppError('CONFLICT', 'You need the Basic level first.');

    const reqs = await tx.select({ id: awardRequirements.id }).from(awardRequirements)
      .where(and(eq(awardRequirements.awardId, awardId), eq(awardRequirements.level, level), eq(awardRequirements.isActive, true)));
    const missing = reqs.filter((q) => !ticked.includes(q.id));
    if (missing.length) throw fieldError({ requirementIds: 'Complete and tick every requirement before proposing.' });

    try {
      const [row] = await tx.insert(awardProposals).values({ awardId, userId: actor.id, level, requirementIds: reqs.map((q) => q.id), note }).returning();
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

export async function approveProposal(actor: CurrentUser, id: unknown, input: { note?: unknown }, meta: RequestMeta) {
  await assertManager(actor);
  const decisionNote = textOf(input.note, 'note', 300);
  return db.transaction(async (tx) => {
    const p = await loadPending(tx, id);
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
    await tx.update(awardProposals)
      .set({ status: 'rejected', decidedBy: actor.id, decidedAt: new Date(), decisionNote: reason, updatedAt: new Date() })
      .where(eq(awardProposals.id, p.id));
    await writeAudit(tx, { actorId: actor.id, meta }, { action: 'AWARD_PROPOSAL_REJECTED', entityType: 'award_proposals', entityId: p.id, reason });
  });
}
