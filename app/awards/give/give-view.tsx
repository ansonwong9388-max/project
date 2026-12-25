'use client';

import { isFoundersAward } from '@/lib/awards/founder';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faTrophy } from '@fortawesome/free-solid-svg-icons';
import { giveAwardAction } from '@/app/actions/awards';
import { ErrorBanner, Field, FlagBadge, Select, StateCard, SubmitLabel } from '@/app/components/ui';
import { TIERS, TIER_LABEL, isTier, type Tier } from '@/lib/awards/tiers';
import type { AwardList, GiveCandidate, HeldAll } from '@/lib/server/awards/service';
import type { RequirementRow } from '@/lib/server/awards/proposals';

type Props = {
  awards: AwardList;
  candidates: GiveCandidate[];
  held: HeldAll[];
  requirements: RequirementRow[];
  progress: { userId: string; requirementId: number }[];
};
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export default function GiveView({ awards, candidates, held, requirements, progress }: Props) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [awardId, setAwardId] = useState('');
  const [level, setLevel] = useState<'basic' | 'advanced' | Tier>('basic');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string | null>(null);

  const award = awards.find((a) => String(a.id) === awardId);
  const kind = award?.kind;
  const isTiered = !!award && award.kind === 'specialised' && award.tiered;
  const reqLevel = kind === 'target' || (kind === 'specialised' && !isTiered) ? 'target' : level;

  // 每位候选成员对当前奖项 / 级别的状态：能不能给、不能给的原因
  const rows = useMemo(() => {
    if (!award) return [];
    const q = search.trim().toLowerCase();
    const reqs = award.officerVerified && (award.kind !== 'specialised' || isFoundersAward(award.name)) ? requirements.filter((r) => r.awardId === award.id && r.level === reqLevel) : [];
    return candidates
      .filter((c) => (award.sectionId === null || c.sectionId === award.sectionId) && (!q || c.fullName.toLowerCase().includes(q)))
      .map((c) => {
        const mine = held.filter((h) => h.userId === c.id);
        let reason: string | null = null;
        if (award.kind === 'achievement') {
          if (!mine.some((h) => h.kind === 'target')) reason = 'Needs Target Award first';
          else if (level === 'advanced' && !mine.some((h) => h.awardId === award.id && h.level === 'basic')) reason = 'Needs Basic first';
        }
        if (!reason && (award.kind !== 'specialised' || award.tiered) && mine.some((h) => h.awardId === award.id && h.level === (award.kind === 'target' ? null : level))) reason = 'Already has it';
        const doneN = reqs.filter((r) => progress.some((p) => p.userId === c.id && p.requirementId === r.id)).length;
        if (!reason && reqs.length && doneN < reqs.length) reason = `Requirements ${doneN}/${reqs.length}`;
        return { c, reason };
      })
      .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || a.c.fullName.localeCompare(b.c.fullName))
      .slice(0, 200);
  }, [award, candidates, held, requirements, progress, level, reqLevel, search]);

  const pick = (id: string) => setIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const readyIds = rows.filter((r) => !r.reason).map((r) => r.c.id);
  const reset = () => { setError(null); setFields({}); setDone(null); };

  const give = () =>
    start(async () => {
      reset();
      const res = await giveAwardAction({ awardId: Number(awardId), userIds: ids, awardedOn: date, note, level: kind === 'achievement' || isTiered ? level : undefined });
      if (!res.ok) { setError(res.message ?? 'Something went wrong.'); setFields(res.fieldErrors ?? {}); return; }
      setDone(`Awarded to ${ids.length} member(s).`);
      setIds([]);
      setNote('');
      router.refresh();
    });

  if (awards.length === 0 || candidates.length === 0) {
    return <StateCard icon={faTrophy} title="Nothing to give yet" text={awards.length === 0 ? 'There are no active awards.' : 'There are no members to give awards to.'} />;
  }

  return (
    <>
      <div className="mt-3 mb-5">
        <h1 className="text-xl md:text-2xl font-bold tracking-tight">Give award</h1>
        <p className="text-sm text-muted">Choose an award, tick the members, and give it. Members who are not ready are shown at the bottom and cannot be selected.</p>
      </div>

      <ErrorBanner message={error} />
      {done && <p role="status" className="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">{done}</p>}

      <div className="card p-4 flex flex-col gap-4">
        <Select label="Award" name="awardId" value={awardId} onChange={(v) => { setAwardId(v); setLevel(awards.find((a) => String(a.id) === v)?.tiered ? 'bronze' : 'basic'); setIds([]); reset(); }} options={awards.map((a) => ({ value: String(a.id), label: a.name }))} error={fields.awardId} required onPage />
        {kind === 'achievement' && (
          <Select label="Level" name="level" value={level} onChange={(v) => { setLevel(v === 'advanced' ? 'advanced' : 'basic'); setIds([]); }} options={[{ value: 'basic', label: 'Basic' }, { value: 'advanced', label: 'Advanced (needs Basic first)' }]} error={fields.level} required onPage />
        )}
        {isTiered && (
          <Select label="Level" name="level" value={level} onChange={(v) => { setLevel(isTier(v) ? v : 'bronze'); setIds([]); }} options={TIERS.map((t) => ({ value: t, label: TIER_LABEL[t] }))} error={fields.level} required onPage />
        )}
        {award && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Date" name="awardedOn" type="date" value={date} onChange={setDate} error={fields.awardedOn} required onPage />
              <Field label="Note (optional)" name="note" value={note} onChange={setNote} error={fields.note} maxLength={300} onPage />
            </div>
            <div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex-1 min-w-48"><Field label="Search members" name="search" value={search} onChange={setSearch} onPage /></div>
                <button type="button" className="btn-secondary" disabled={!readyIds.length} onClick={() => setIds(ids.length === readyIds.length ? [] : readyIds)}>{ids.length === readyIds.length && ids.length > 0 ? 'Clear' : `Select all ready (${readyIds.length})`}</button>
              </div>
              <ul className="mt-2 max-h-96 overflow-y-auto rounded-lg border border-line divide-y divide-line" aria-label="Members">
                {rows.map(({ c, reason }) => (
                  <li key={c.id}>
                    <label className={`flex items-center gap-3 px-3 min-h-11 ${reason ? 'opacity-60' : 'cursor-pointer hover:bg-subtle'}`}>
                      <input type="checkbox" disabled={!!reason} checked={ids.includes(c.id)} onChange={() => pick(c.id)} />
                      <span className="flex-1 break-words">{c.fullName}</span>
                      {reason ? <FlagBadge>{reason}</FlagBadge> : <span className="text-xs text-muted">{c.sectionName}</span>}
                    </label>
                  </li>
                ))}
                {rows.length === 0 && <li className="px-3 py-3 text-sm text-muted">No members found.</li>}
              </ul>
              {fields.userIds && <p className="text-sm text-red-300 mt-1">{fields.userIds}</p>}
            </div>
            <div className="flex justify-end">
              <button className="btn-primary max-md:w-full" disabled={busy || ids.length === 0} onClick={give}>
                <FontAwesomeIcon icon={faTrophy} /> <SubmitLabel pending={busy} idle={`Give to ${ids.length} member(s)`} busy="Saving..." />
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
