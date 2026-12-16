import type { Metadata } from 'next';
import Link from 'next/link';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward, faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { requireUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { listAllHeld, listAwards, listGiveCandidates } from '@/lib/server/awards/service';
import { listProgress, listRequirements } from '@/lib/server/awards/proposals';
import { StateCard } from '@/app/components/ui';
import GiveView from './give-view';

export const metadata: Metadata = { title: 'Give award - BB6th Sibu' };

// 只有 awards.manage（Captain / Superadmin / 获委派的军官）能进来；颁发的规则仍然由服务器再检查一次
export default async function GiveAwardPage() {
  const user = await requireUser();
  if (!(await can(user, 'awards.manage'))) {
    return <StateCard icon={faAward} title="Not allowed" text="Only officers who can manage awards can give them." action={<Link href="/awards" className="btn-secondary">Back to awards</Link>} />;
  }
  const [awards, candidates, held, requirements, progress] = await Promise.all([listAwards(), listGiveCandidates(), listAllHeld(), listRequirements(), listProgress(user, true)]);
  return (
    <div className="max-w-4xl mx-auto">
      <Link href="/awards" className="back-link"><FontAwesomeIcon icon={faChevronLeft} /> Awards</Link>
      <GiveView awards={awards.filter((a) => a.isActive)} candidates={candidates} held={held} requirements={requirements.filter((r) => r.isActive)} progress={progress} />
    </div>
  );
}
