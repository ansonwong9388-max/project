'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import { setRequirementDoneAction } from '@/app/actions/awards';
import { ErrorBanner, FlagBadge } from '@/app/components/ui';
import type { CheckItem } from '@/lib/awards/president';
import type { RequirementRow } from '@/lib/server/awards/proposals';

const LABEL: Record<string, string> = { basic: 'Basic', advanced: 'Advanced', target: 'Requirements', bronze: 'Bronze', silver: 'Silver', gold: 'Gold' };
const ORDER = ['target', 'basic', 'advanced', 'bronze', 'silver', 'gold'];

type Props = {
  award: { id: number; name: string; kind: string; tiered: boolean; officerVerified: boolean };
  member: { id: string; fullName: string; subtitle: string };
  requirements: RequirementRow[];
  done: number[];
  held: { level: string | null; awardedOn: string }[];
  canTick: boolean;
  checklist: CheckItem[] | null;
  proposal: { level: string; status: string; requirementIds: number[]; date: string; certificateId: string | null } | null;
};

export default function MemberProgressView({ award, member, requirements, done, held, canTick, checklist, proposal }: Props) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const levels = ORDER.filter((lv) => requirements.some((r) => r.level === lv));
  const tick = (requirementId: number, checked: boolean) =>
    start(async () => {
      setError(null);
      const res = await setRequirementDoneAction({ userId: member.id, requirementId, done: checked });
      if (!res.ok) { setError(res.message ?? 'Something went wrong.'); return; }
      router.refresh();
    });

  return (
    <>
      <div className="mt-3 mb-5">
        <h1 className="text-xl md:text-2xl font-bold tracking-tight break-words">{member.fullName}</h1>
        <p className="text-sm text-muted">{member.subtitle} · {award.name}</p>
        {held.length > 0 && <p className="text-sm text-emerald-300 mt-1">Has this award: {held.map((h) => `${h.level ? `${LABEL[h.level]} · ` : ''}${h.awardedOn}`).join(', ')}</p>}
      </div>
      <ErrorBanner message={error} />
      {checklist && (
        <section className="card p-4 mb-4" aria-label="Eligibility">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="font-semibold">Eligibility</h2>
            <FlagBadge>{checklist.every((c) => c.ok) ? 'Ready' : `${checklist.filter((c) => c.ok).length}/${checklist.length} met`}</FlagBadge>
          </div>
          <p className="text-xs text-muted mb-3">Checked automatically from the member&apos;s profile and awards. No proposal is needed to see this.</p>
          <ol className="text-sm text-fg-2 space-y-2">
            {checklist.map((c) => (
              <li key={c.label} className={`flex items-start gap-3 rounded-lg border px-3 py-2 ${c.ok ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-line bg-surface'}`}>
                <span aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 rounded-full grid place-items-center text-xs ${c.ok ? 'bg-emerald-500 text-white' : 'border border-line text-muted'}`}>{c.ok ? <FontAwesomeIcon icon={faCheck} /> : '✕'}</span>
                <span className="flex-1 break-words">{c.label}<span className="block text-xs text-muted">{c.detail}<span className="sr-only">{c.ok ? ' (met)' : ' (not met)'}</span></span></span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {proposal?.certificateId && (
        <section className="card p-4 mb-4" aria-label="Certificate">
          <h2 className="font-semibold mb-2">Certificate · {proposal.date}</h2>
          <a href={`/awards/certificate/${proposal.certificateId}`} target="_blank" rel="noopener">
            {/* eslint-disable-next-line @next/next/no-img-element -- 需要登录才能读取，不经过图片优化器 */}
            <img src={`/awards/certificate/${proposal.certificateId}`} alt={`Certificate uploaded by ${member.fullName}`} className="max-h-80 w-auto rounded-lg border border-line" />
          </a>
        </section>
      )}
      {proposal && !award.officerVerified && !checklist && (() => {
        const list = requirements.filter((r) => r.level === proposal.level);
        return (
          <section className="card p-4 mb-4" aria-label="Proposal">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-semibold">Proposal{LABEL[proposal.level] && proposal.level !== 'target' ? ` · ${LABEL[proposal.level]}` : ''} · {proposal.date}</h2>
              <FlagBadge>{proposal.status}</FlagBadge>
            </div>
            <p className="text-xs text-muted mb-3">Requirements the member ticked as completed when proposing.</p>
            {list.length === 0 && <p className="text-sm text-muted">No requirements at this level.</p>}
            <ol className="text-sm text-fg-2 space-y-2">
              {list.map((x) => {
                const on = proposal.requirementIds.includes(x.id);
                return (
                  <li key={x.id} className={`flex items-start gap-3 rounded-lg border px-3 py-2 ${on ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-line bg-surface'}`}>
                    <span aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 rounded-full grid place-items-center text-xs ${on ? 'bg-emerald-500 text-white' : 'border border-line text-muted'}`}>{on ? <FontAwesomeIcon icon={faCheck} /> : '✕'}</span>
                    <span className="break-words">{x.text}<span className="sr-only">{on ? ' (achieved)' : ' (not achieved)'}</span></span>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })()}
      {!award.officerVerified && !checklist && !proposal && <p className="card p-4 text-sm text-muted mb-4">This member has not proposed this award yet.</p>}
      {award.officerVerified && levels.length === 0 && <p className="card p-4 text-sm text-muted">No requirements set yet.</p>}
      {!canTick && award.officerVerified && levels.length > 0 && <p className="text-xs text-muted mb-3">Only the Captain or Superadmin can tick requirements.</p>}
      <div className="flex flex-col gap-4">
        {award.officerVerified && levels.map((lv) => {
          const list = requirements.filter((r) => r.level === lv);
          const n = list.filter((r) => done.includes(r.id)).length;
          return (
            <section key={lv} className="card p-4" aria-label={LABEL[lv]}>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="font-semibold">{LABEL[lv]}</h2>
                <FlagBadge>{n >= list.length ? 'Ready' : `${n}/${list.length} done`}</FlagBadge>
              </div>
              <div className="h-2 rounded-full bg-subtle mb-3" role="progressbar" aria-valuemin={0} aria-valuemax={list.length} aria-valuenow={n}>
                <div className="h-2 rounded-full bg-emerald-500" style={{ width: `${list.length ? (n / list.length) * 100 : 0}%` }} />
              </div>
              <ol className="text-sm text-fg-2 space-y-2">
                {list.map((x, i) => {
                  const on = done.includes(x.id);
                  const box = `flex items-start gap-3 rounded-lg border px-3 py-2 w-full text-left ${on ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-line bg-surface'}`;
                  const mark = <span aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 rounded-full grid place-items-center text-xs ${on ? 'bg-emerald-500 text-white' : 'border border-line text-muted'}`}>{on ? <FontAwesomeIcon icon={faCheck} /> : i + 1}</span>;
                  return (
                    <li key={x.id}>
                      {canTick ? (
                        <button type="button" disabled={busy} aria-pressed={on} className={`${box} hover:border-violet-400 disabled:opacity-50`} onClick={() => tick(x.id, !on)}>{mark}<span className="break-words">{x.text}</span></button>
                      ) : (
                        <div className={box}>{mark}<span className="break-words">{x.text}<span className="sr-only">{on ? ' (achieved)' : ' (not yet achieved)'}</span></span></div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
    </>
  );
}
