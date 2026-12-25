import type { Metadata } from 'next';
import Link from 'next/link';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward, faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { requireUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { listAllHeld, listAwards, listGiveCandidates } from '@/lib/server/awards/service';
import { listProgress, listRequirements } from '@/lib/server/awards/proposals';
import { StateCard } from '@/app/components/ui';
import GiveDetailView from './give-detail-view';

export const metadata: Metadata = { title: 'Give award - BB6th Sibu' };

type SP = { level?: string; user?: string };

// 详细颁发页：从奖项的 Give 按钮进来；只有 awards.manage 能用，规则仍由服务器再检查一次
export default async function GiveDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requireUser();
  if (!(await can(user, 'awards.manage'))) {
    return <StateCard icon={faAward} title="Not allowed" text="Only officers who can manage awards can give them." action={<Link href="/awards" className="btn-secondary">Back to awards</Link>} />;
  }
  const { id } = await params;
  const sp = await searchParams;
  const [awards, candidates, held, requirements, progress] = await Promise.all([listAwards(), listGiveCandidates(), listAllHeld(), listRequirements(), listProgress(user, true)]);
  const award = awards.find((a) => String(a.id) === id);
  if (!award || !award.isActive) {
    return <StateCard icon={faAward} title="Award not found" text="This award does not exist or is inactive." action={<Link href="/awards" className="btn-secondary">Back to awards</Link>} />;
  }
  const level = (['advanced', 'bronze', 'silver', 'gold'] as const).find((l) => l === sp.level) ?? (award.tiered ? 'bronze' : 'basic');
  const preselect = typeof sp.user === 'string' ? sp.user : null;
  return (
    <div className="max-w-4xl mx-auto">
      <Link href={`/awards/${award.id}`} className="back-link"><FontAwesomeIcon icon={faChevronLeft} /> {award.name}</Link>
      <GiveDetailView
        award={award}
        initialLevel={level}
        preselect={preselect}
        candidates={candidates}
        held={held}
        requirements={requirements.filter((r) => r.isActive && r.awardId === award.id)}
        progress={progress}
        canTick={award.kind !== 'target' || user.isCaptain || user.isSuperadmin}
      />
    </div>
  );
}
