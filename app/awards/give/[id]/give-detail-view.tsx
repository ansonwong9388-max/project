'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward, faCheck, faTrophy } from '@fortawesome/free-solid-svg-icons';
import { giveAwardAction, setRequirementDoneAction } from '@/app/actions/awards';
import { ErrorBanner, Field, FlagBadge, Select } from '@/app/components/ui';
import { SubmitLabel } from '@/app/components/ui';
import { TIERS, TIER_LABEL, isTier } from '@/lib/awards/tiers';
import { isFoundersAward } from '@/lib/awards/founder';
import { PRESIDENT_REQUIREMENTS, isPresidentsAward } from '@/lib/awards/president';
import type { AwardList, GiveCandidate, HeldAll } from '@/lib/server/awards/service';
import type { RequirementRow } from '@/lib/server/awards/proposals';

type Props = {
  award: AwardList[number];
  initialLevel: 'basic' | 'advanced' | 'bronze' | 'silver' | 'gold';
  preselect: string | null;
  candidates: GiveCandidate[];
  held: HeldAll[];
  requirements: RequirementRow[];
  progress: { userId: string; requirementId: number }[];
  canTick: boolean;
};
const KIND_LABEL = { target: 'Target Award', achievement: 'Achievement Award', specialised: 'Specialised Award' } as const;
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export default function GiveDetailView({ award, initialLevel, preselect, candidates, held, requirements, progress, canTick }: Props) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [level, setLevel] = useState<'basic' | 'advanced' | 'bronze' | 'silver' | 'gold'>(initialLevel);
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string | null>(null);

  const isTarget = award.kind === 'target';
  const isAchievement = award.kind === 'achievement';
  const isTiered = award.kind === 'specialised' && award.tiered;
  const reqLevel = isTarget || !(isTiered || isAchievement) ? 'target' : level;
  const levelLabel = isTarget ? 'Target' : isTier(level) && isTiered ? TIER_LABEL[level] : isAchievement ? (level === 'basic' ? 'Basic' : 'Advanced') : null;
  // 分级专项奖的条件只是参考，不需要逐个勾选
  const reqs = award.officerVerified && (award.kind !== 'specialised' || isFoundersAward(award.name)) ? requirements.filter((r) => r.level === reqLevel) : [];
  const shownReqs = isTiered ? requirements.filter((r) => r.level === level) : reqs;

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return candidates
      .filter((c) => (award.sectionId === null || c.sectionId === award.sectionId) && (!q || c.fullName.toLowerCase().includes(q)))
      .map((c) => {
        const mine = held.filter((h) => h.userId === c.id);
        const doneIds = new Set(progress.filter((p) => p.userId === c.id).map((p) => p.requirementId));
        const doneN = reqs.filter((r) => doneIds.has(r.id)).length;
        let reason: string | null = null;
        if (isAchievement) {
          if (!mine.some((h) => h.kind === 'target')) reason = 'Needs Target Award first';
          else if (level === 'advanced' && !mine.some((h) => h.awardId === award.id && h.level === 'basic')) reason = 'Needs Basic first';
        }
        if (!reason && (!(award.kind === 'specialised') || isTiered) && mine.some((h) => h.awardId === award.id && h.level === (isTarget ? null : level))) reason = 'Already has it';
        if (!reason && reqs.length && doneN < reqs.length) reason = `Requirements ${doneN}/${reqs.length}`;
        return { c, reason, doneIds, doneN };
      })
      .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || a.c.fullName.localeCompare(b.c.fullName))
      .slice(0, 300);
  }, [award, candidates, held, progress, reqs, level, isAchievement, isTarget, isTiered, search]);

  // 从成员那一行的 Give 进来：只预选能给的那位
  const [seeded, setSeeded] = useState(false);
  if (!seeded) {
    setSeeded(true);
    const r = preselect ? rows.find((x) => x.c.id === preselect && !x.reason) : null;
    if (r) setIds([r.c.id]);
  }

  const readyIds = rows.filter((r) => !r.reason).map((r) => r.c.id);
  const chosen = rows.filter((r) => ids.includes(r.c.id));
  const pick = (id: string) => setIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const tick = (userId: string, requirementId: number, checked: boolean) =>
    start(async () => {
      reset();
      const res = await setRequirementDoneAction({ userId, requirementId, done: checked });
      if (!res.ok) { setError(res.message ?? 'Something went wrong.'); return; }
      router.refresh();
    });
  const reset = () => { setError(null); setFields({}); setDone(null); };

  const give = () =>
    start(async () => {
      reset();
      const res = await giveAwardAction({ awardId: award.id, userIds: ids, awardedOn: date, note, level: isAchievement || isTiered ? level : undefined });
      if (!res.ok) { setError(res.message ?? 'Something went wrong.'); setFields(res.fieldErrors ?? {}); return; }
      setDone(`${award.name}${levelLabel ? ` (${levelLabel})` : ''} given to ${ids.length} member(s).`);
      setIds([]);
      setNote('');
      router.refresh();
    });

  return (
    <>
      <div className="flex items-start gap-3 mt-3 mb-5">
        <div className="h-12 w-12 shrink-0 rounded-full bg-amber-500/15 text-amber-300 grid place-items-center text-xl"><FontAwesomeIcon icon={faAward} /></div>
        <div className="min-w-0">
          <h1 className="text-xl md:text-2xl font-bold tracking-tight break-words">Give {award.name}</h1>
          <p className="text-sm text-muted">{KIND_LABEL[award.kind]}{award.sectionName ? ` · ${award.sectionName} only` : ''}</p>
          {award.description && <p className="text-sm text-fg-2 mt-1 break-words">{award.description}</p>}
        </div>
      </div>

      <ErrorBanner message={error} />
      {done && <p role="status" className="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">{done}</p>}

      <div className="flex flex-col gap-4">
        <section className="card p-4 flex flex-col gap-4">
          <h2 className="font-semibold">1. Details</h2>
          {isAchievement && (
            <Select label="Level" name="level" value={level} onChange={(v) => { setLevel(v === 'advanced' ? 'advanced' : 'basic'); setIds([]); reset(); }} options={[{ value: 'basic', label: 'Basic' }, { value: 'advanced', label: 'Advanced (needs Basic first)' }]} error={fields.level} required onPage />
          )}
          {isTiered && (
            <Select label="Level" name="level" value={level} onChange={(v) => { setLevel(isTier(v) ? v : 'bronze'); setIds([]); reset(); }} options={TIERS.map((t) => ({ value: t, label: TIER_LABEL[t] }))} error={fields.level} required onPage />
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date awarded" name="awardedOn" type="date" value={date} onChange={setDate} error={fields.awardedOn} required onPage />
            <Field label="Note (optional)" name="note" value={note} onChange={setNote} error={fields.note} maxLength={300} onPage />
          </div>
          {isPresidentsAward(award.name) && (
            <div>
              <p className="text-sm font-medium mb-1">Requirements (checked automatically from the member&apos;s profile and awards)</p>
              <ol className="text-sm text-fg-2 space-y-2">{PRESIDENT_REQUIREMENTS.map((t, i) => <li key={t} className="flex items-start gap-3 rounded-lg border border-line bg-surface px-3 py-2"><span className="w-5 shrink-0 text-muted">{i + 1}.</span><span className="break-words">{t}</span></li>)}</ol>
            </div>
          )}
          {shownReqs.length > 0 && (
            <div>
              <p className="text-sm font-medium mb-1">Requirements for {levelLabel}</p>
              <ol className="list-decimal pl-5 text-sm text-fg-2 space-y-1">{shownReqs.map((r) => <li key={r.id} className="break-words">{r.text}</li>)}</ol>
              {!isTiered && <p className="text-xs text-muted mt-1">A member is ready only when every requirement is ticked.{canTick ? ' Click a numbered box beside a member to tick it, click again to clear.' : ' Only the Captain or Superadmin can tick these.'}</p>}
            </div>
          )}
        </section>

        <section className="card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="font-semibold">2. Choose members <span className="text-sm font-normal text-muted">({readyIds.length} ready)</span></h2>
            <button type="button" className="btn-secondary" disabled={!readyIds.length} onClick={() => setIds(ids.length === readyIds.length ? [] : readyIds)}>
              {ids.length > 0 && ids.length === readyIds.length ? 'Clear' : 'Select all ready'}
            </button>
          </div>
          <Field label="Search members" name="search" value={search} onChange={setSearch} onPage />
          <ul className="mt-2 max-h-[28rem] overflow-y-auto rounded-lg border border-line divide-y divide-line" aria-label="Members">
            {rows.map(({ c, reason, doneIds }) => (
              <li key={c.id}>
                <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 min-h-11 ${reason ? 'opacity-90' : 'hover:bg-subtle'}`}>
                  <label className={`flex flex-1 basis-48 items-center gap-3 min-w-0 py-1 ${reason ? 'opacity-70' : 'cursor-pointer'}`}>
                    <input type="checkbox" disabled={!!reason} checked={ids.includes(c.id)} onChange={() => pick(c.id)} />
                    <span className="flex-1 break-words">{c.fullName}<span className="block text-xs text-muted">{c.sectionName}</span></span>
                  </label>
                  {reason && <FlagBadge>{reason}</FlagBadge>}
                  {reqs.length > 0 && (
                    <div className="flex gap-1.5" role="group" aria-label={`Requirements for ${c.fullName}`}>
                      {reqs.map((r, i) => {
                        const on = doneIds.has(r.id);
                        const box = `h-9 w-9 rounded-md border grid place-items-center text-sm ${on ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-400' : 'border-line text-muted'}`;
                        const face = on ? <FontAwesomeIcon icon={faCheck} /> : <span className="text-xs opacity-50">{i + 1}</span>;
                        return canTick ? (
                          <button key={r.id} type="button" disabled={busy} title={r.text} aria-pressed={on} aria-label={`${i + 1}. ${r.text}`} className={`${box} hover:border-violet-400 disabled:opacity-50`} onClick={() => tick(c.id, r.id, !on)}>{face}</button>
                        ) : (
                          <span key={r.id} title={r.text} aria-label={`${i + 1}. ${r.text}: ${on ? 'done' : 'not done'}`} className={box}>{face}</span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </li>
            ))}
            {rows.length === 0 && <li className="px-3 py-3 text-sm text-muted">No members found.</li>}
          </ul>
          {fields.userIds && <p className="text-sm text-red-300 mt-1">{fields.userIds}</p>}
        </section>

        <section className="card p-4">
          <h2 className="font-semibold mb-2">3. Review and give</h2>
          {chosen.length === 0 ? (
            <p className="text-sm text-muted">No members selected yet.</p>
          ) : (
            <p className="text-sm text-fg-2 break-words">
              Giving <strong>{award.name}{levelLabel ? ` · ${levelLabel}` : ''}</strong> dated <strong>{date}</strong> to {chosen.length} member(s): {chosen.map((r) => r.c.fullName).join(', ')}.
            </p>
          )}
          <div className="flex justify-end mt-3">
            <button className="btn-primary max-md:w-full" disabled={busy || ids.length === 0} onClick={give}>
              <FontAwesomeIcon icon={faTrophy} /> <SubmitLabel pending={busy} idle={`Give to ${ids.length} member(s)`} busy="Saving..." />
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
