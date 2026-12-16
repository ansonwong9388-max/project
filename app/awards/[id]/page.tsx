import type { Metadata } from 'next';
import Link from 'next/link';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward, faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { requireUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { AppError } from '@/lib/server/errors';
import { getAwardDetail } from '@/lib/server/awards/service';
import { StateCard } from '@/app/components/ui';
import { listProgress, listRequirements } from '@/lib/server/awards/proposals';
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
  // 得奖名单只给 Captain / Superadmin / 获委派的军官看：其他人只拿到人数，不拿到名字
  if (!canManage) data = { ...data, recipients: [], stages: data.stages.map((s) => ({ ...s, members: [] })) };
  const [allReqs, progress] = await Promise.all([listRequirements(), listProgress(user, canManage)]);
  const awardId = data.award.id;
  const requirements = allReqs.filter((r) => r.awardId === awardId);
  return (
    <div className="max-w-6xl mx-auto">
      <Link href="/awards" className="back-link"><FontAwesomeIcon icon={faChevronLeft} /> Awards</Link>
      <AwardDetailView data={data} canManage={canManage} canTick={canManage && data.award.officerVerified && (data.award.kind !== 'target' || user.isCaptain || user.isSuperadmin)} requirements={requirements} progress={progress} />
    </div>
  );
}
