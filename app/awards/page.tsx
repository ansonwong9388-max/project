import type { Metadata } from 'next';
import { requireUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { listAwardSections, listAwards, listGiveCandidates, listRecipients } from '@/lib/server/awards/service';
import { awardDivision, isSenior, listOwnHeld, getPresidentChecklist, listProposals, listRequirements } from '@/lib/server/awards/proposals';
import AwardsView from './awards-view';

export const metadata: Metadata = { title: 'Awards - BB6th Sibu' };

// 所有登入的人都能看；新增奖项、颁发、收回需要 awards.manage（军官，由 Captain 指派）
export default async function AwardsPage() {
  const user = await requireUser();
  const canManage = await can(user, 'awards.manage');
  const [awards, recipients, sectionList, candidates, requirements, proposals, senior, held] = await Promise.all([listAwards(), canManage ? listRecipients() : Promise.resolve([]), listAwardSections(), canManage ? listGiveCandidates() : Promise.resolve([]), listRequirements(), listProposals(user, canManage), user.isSuperadmin ? false : isSenior(user.id), user.isSuperadmin ? Promise.resolve([]) : listOwnHeld(user.id)]);
  const president = !user.isSuperadmin && senior ? await getPresidentChecklist(user.id) : null;
  const division = await awardDivision(user.id, canManage || user.isSuperadmin);
  // 只有管理者能看两边；其他人只拿到自己组别的奖项
  const visible = division === 'both' ? awards : awards.filter((a) => a.division === division);
  return <AwardsView division={division} awards={visible} recipients={recipients} candidates={candidates} sections={sectionList} requirements={requirements} proposals={proposals} isSenior={senior} president={president} held={held} canManage={canManage} approver={user.isCaptain ? 'captain' : user.isSuperadmin ? 'officer' : null} />;
}
