'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/server/auth/session';
import { toActionError, type ActionResult } from '@/lib/server/errors';
import { getRequestMeta } from '@/lib/server/request';
import * as svc from '@/lib/server/awards/service';
import * as prop from '@/lib/server/awards/proposals';

// 权限检查在服务层（awards.manage，只限军官）
async function run(fn: () => Promise<unknown>): Promise<ActionResult> {
  try {
    await fn();
    revalidatePath('/awards', 'layout');
    return { ok: true };
  } catch (err) {
    return toActionError(err);
  }
}

export async function createAwardAction(input: { name: string; description: string; category: string; kind?: string; sectionId: number | null; officerVerified?: boolean; tiered?: boolean; division?: string }) {
  return run(async () => svc.createAward(await requireUser(), input, await getRequestMeta()));
}
export async function updateAwardAction(id: number, input: { name?: string; description?: string; category?: string; kind?: string; sectionId?: number | null; officerVerified?: boolean; tiered?: boolean; isActive?: boolean }) {
  return run(async () => svc.updateAward(await requireUser(), id, input, await getRequestMeta()));
}
export async function giveAwardAction(input: { awardId: number; userIds: string[]; awardedOn: string; note: string; level?: string }) {
  return run(async () => svc.giveAward(await requireUser(), input, await getRequestMeta()));
}
export async function revokeAwardAction(id: string, reason: string) {
  return run(async () => svc.revokeAward(await requireUser(), id, { reason }, await getRequestMeta()));
}

// ─── 达标条件 / 奖项申请 ──────────────────────────────
export async function createRequirementAction(input: { awardId: number; level: string; text: string }) {
  return run(async () => prop.createRequirement(await requireUser(), input, await getRequestMeta()));
}
export async function updateRequirementAction(id: number, input: { text?: string; isActive?: boolean }) {
  return run(async () => prop.updateRequirement(await requireUser(), id, input, await getRequestMeta()));
}
export async function setRequirementDoneAction(input: { userId: string; requirementId: number; done: boolean }) {
  return run(async () => prop.setRequirementDone(await requireUser(), input, await getRequestMeta()));
}
// 证书是档案，用 FormData 传
export async function proposeAwardAction(input: { awardId: number; level: string; requirementIds: number[]; note: string }, upload?: FormData) {
  return run(async () => prop.proposeAward(await requireUser(), { ...input, certificate: upload?.get('certificate') }, await getRequestMeta()));
}
export async function cancelProposalAction(id: string) {
  return run(async () => prop.cancelProposal(await requireUser(), id, await getRequestMeta()));
}
export async function approveProposalAction(id: string, note: string) {
  return run(async () => prop.approveProposal(await requireUser(), id, { note }, await getRequestMeta()));
}
export async function rejectProposalAction(id: string, reason: string) {
  return run(async () => prop.rejectProposal(await requireUser(), id, { reason }, await getRequestMeta()));
}
