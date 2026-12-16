import type { Metadata } from 'next';
import { requireUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { listAwardSections, listAwards, listGiveCandidates, listRecipients } from '@/lib/server/awards/service';
import { isSenior, listOwnHeld, listProposals, listRequirements } from '@/lib/server/awards/proposals';
import AwardsView from './awards-view';

export const metadata: Metadata = { title: 'Awards - BB6th Sibu' };

// 所有登入的人都能看；新增奖项、颁发、收回需要 awards.manage（军官，由 Captain 指派）
export default async function AwardsPage() {
  const user = await requireUser();
  const canManage = await can(user, 'awards.manage');
  const [awards, recipients, sectionList, candidates, requirements, proposals, senior, held] = await Promise.all([listAwards(), canManage ? listRecipients() : Promise.resolve([]), listAwardSections(), canManage ? listGiveCandidates() : Promise.resolve([]), listRequirements(), listProposals(user, canManage), user.isSuperadmin ? false : isSenior(user.id), user.isSuperadmin ? Promise.resolve([]) : listOwnHeld(user.id)]);
  return <AwardsView awards={awards} recipients={recipients} candidates={candidates} sections={sectionList} requirements={requirements} proposals={proposals} isSenior={senior} held={held} canManage={canManage} />;
}
