import type { Metadata } from 'next';
import Link from 'next/link';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward, faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { db } from '@/lib/db/client';
import { awardProposalCertificates, awardProposals, memberAwards, ranks, sections, users } from '@/lib/db/schema';
import { requireUser } from '@/lib/server/auth/session';
import { can } from '@/lib/server/authz';
import { listAwards } from '@/lib/server/awards/service';
import { isFoundersAward } from '@/lib/awards/founder';
import { isPresidentsAward } from '@/lib/awards/president';
import { getPresidentChecklist, listProgress, listRequirements } from '@/lib/server/awards/proposals';
import { StateCard } from '@/app/components/ui';
import MemberProgressView from './member-progress';

export const metadata: Metadata = { title: 'Member progress - BB6th Sibu' };

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// 只有军官（awards.manage）能看别人的进度；勾选只限 Captain / Superadmin
export default async function MemberProgressPage({ params }: { params: Promise<{ id: string; userId: string }> }) {
  const user = await requireUser();
  const { id, userId } = await params;
  const back = <Link href={`/awards/${Number(id) || ''}`} className="btn-secondary">Back to award</Link>;
  if (!(await can(user, 'awards.manage'))) return <StateCard icon={faAward} title="Not allowed" text="Only officers can see a member's award progress." action={<Link href="/awards" className="btn-secondary">Back to awards</Link>} />;
  const award = (await listAwards()).find((a) => a.id === Number(id));
  const [member] = isUuid(userId)
    ? await db.select({ id: users.id, fullName: users.fullName, sectionName: sections.name, rankName: ranks.name, accountType: users.accountType }).from(users)
        .leftJoin(sections, eq(sections.id, users.sectionId)).leftJoin(ranks, eq(ranks.id, users.rankId)).where(eq(users.id, userId))
    : [];
  if (!award || !member || member.accountType !== 'member') return <StateCard icon={faAward} title="Not found" action={back} />;
  const [reqs, progress, held] = await Promise.all([
    listRequirements(), listProgress(user, true),
    db.select({ level: memberAwards.level, awardedOn: memberAwards.awardedOn }).from(memberAwards).where(and(eq(memberAwards.userId, userId), eq(memberAwards.awardId, award.id), isNull(memberAwards.revokedAt))),
  ]);
  const [prop] = await db.select({ level: awardProposals.level, status: awardProposals.status, requirementIds: awardProposals.requirementIds, createdAt: awardProposals.createdAt, certificateId: awardProposalCertificates.proposalId }).from(awardProposals)
    .leftJoin(awardProposalCertificates, eq(awardProposalCertificates.proposalId, awardProposals.id))
    .where(and(eq(awardProposals.userId, userId), eq(awardProposals.awardId, award.id))).orderBy(desc(awardProposals.createdAt)).limit(1);
  const checklist = isPresidentsAward(award.name) && member.rankName !== null ? await getPresidentChecklist(userId) : null;
  const canTick = award.officerVerified && award.isActive && (award.kind !== 'target' || user.isCaptain || user.isSuperadmin) && (user.isCaptain || user.isSuperadmin || isFoundersAward(award.name));
  return (
    <div className="max-w-3xl mx-auto">
      <Link href={`/awards/${award.id}`} className="back-link"><FontAwesomeIcon icon={faChevronLeft} /> {award.name}</Link>
      <MemberProgressView
        award={{ id: award.id, name: award.name, kind: award.kind, tiered: award.tiered, officerVerified: award.officerVerified }}
        member={{ id: member.id, fullName: member.fullName, subtitle: [member.sectionName, member.rankName].filter(Boolean).join(' · ') }}
        requirements={reqs.filter((r) => r.awardId === award.id && r.isActive)}
        done={progress.filter((p) => p.userId === userId).map((p) => p.requirementId)}
        held={held.map((h) => ({ level: h.level, awardedOn: h.awardedOn }))}
        canTick={canTick}
        checklist={checklist}
        proposal={prop ? { level: prop.level, status: prop.status, requirementIds: prop.requirementIds, date: prop.createdAt.toISOString().slice(0, 10), certificateId: prop.certificateId } : null}
      />
    </div>
  );
}
