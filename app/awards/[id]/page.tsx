import type { Metadata } from 'next';
import Link from 'next/link';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward, faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { requireUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { AppError } from '@/lib/server/errors';
import { getAwardDetail } from '@/lib/server/awards/service';
import { StateCard } from '@/app/components/ui';
import { isFoundersAward } from '@/lib/awards/founder';
import { isPresidentsAward } from '@/lib/awards/president';
import { awardDivision, isSenior, listOwnHeld, listProposals, listProgress, listRequirements, presidentProposeBlock, founderProposeBlock, getPresidentChecklist } from '@/lib/server/awards/proposals';
import AwardDetailView from './award-detail';

export const metadata: Metadata = { title: 'Award - BB6th Sibu' };

// 所有登入的人都能看；颁发 / 收回需要 awards.manage
export default async function AwardDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  let data;
  try {
    data = await getAwardDetail(Number(id));
  } catch (err) {
    if (err instanceof AppError) return <StateCard icon={faAward} title="Award not found" action={<Link href="/awards" className="btn-secondary">Back to awards</Link>} />;
    throw err;
  }
  const canManage = await can(user, 'awards.manage');
  // 成员只能看自己组别的奖项
  const division = await awardDivision(user.id, canManage || user.isSuperadmin);
  if (division !== 'both' && data.award.division !== division) return <StateCard icon={faAward} title="Award not found" action={<Link href="/awards" className="btn-secondary">Back to awards</Link>} />;
  // 得奖名单只给 Captain / Superadmin / 获委派的军官看：其他人只拿到人数，不拿到名字
  if (!canManage) data = { ...data, recipients: [], stages: data.stages.map((s) => ({ ...s, members: [] })) };
  const [allReqs, progress] = await Promise.all([listRequirements(), listProgress(user, canManage)]);
  const awardId = data.award.id;
  const requirements = allReqs.filter((r) => r.awardId === awardId);
  // Senior 成员申请：President's Award 直接申请；成就奖（Seniors propose, officers approve）按级别申请。null = 没有按钮
  // 看这个奖项的 Senior 成员：President's Award 的条件按自己的资料逐项打勾
  const checklist = isPresidentsAward(data.award.name) && !canManage && !user.isSuperadmin && (await isSenior(user.id)) ? await getPresidentChecklist(user.id) : null;
  let propose: { level: 'target' | 'basic' | 'advanced'; why: string | null }[] | null = null;
  const a = data.award;
  const isPres = isPresidentsAward(a.name);
  const isFounder = a.kind === 'specialised' && isFoundersAward(a.name);
  if (!canManage && !user.isSuperadmin && (isPres || isFounder || (a.kind === 'achievement' && !a.officerVerified)) && (await isSenior(user.id))) {
    if (isFounder) propose = [{ level: 'target', why: !a.isActive ? 'This award is inactive' : await founderProposeBlock(user.id, awardId) }];
    else if (isPres) propose = [{ level: 'target', why: await presidentProposeBlock(user.id, awardId) }];
    else {
      const [held, mine] = await Promise.all([listOwnHeld(user.id), listProposals(user, false)]);
      const holds = (lv: string) => held.some((h) => h.awardId === awardId && h.level === lv);
      const pending = (lv: string) => mine.some((x) => x.status === 'pending' && x.awardId === awardId && x.level === lv);
      propose = (['basic', 'advanced'] as const).map((lv) => ({
        level: lv,
        why: holds(lv) ? 'Already achieved' : !held.some((h) => h.kind === 'target') ? 'Earn the Target Award first' : lv === 'advanced' && !holds('basic') ? 'Needs Basic first' : pending(lv) ? 'Proposal pending' : !a.isActive ? 'This award is inactive' : null,
      }));
    }
  }
  return (
    <div className="max-w-6xl mx-auto">
      <Link href="/awards" className="back-link"><FontAwesomeIcon icon={faChevronLeft} /> Awards</Link>
      <AwardDetailView data={data} canManage={canManage} canTick={canManage && data.award.officerVerified && (data.award.kind !== 'target' || user.isCaptain || user.isSuperadmin)} requirements={requirements} progress={progress} propose={propose} checklist={checklist} />
    </div>
  );
}
