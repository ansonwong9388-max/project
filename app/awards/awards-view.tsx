'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward, faBan, faPen, faPlus, faTrophy, faCheck } from '@fortawesome/free-solid-svg-icons';
import { approveProposalAction, cancelProposalAction, createAwardAction, createRequirementAction, giveAwardAction, proposeAwardAction, rejectProposalAction, revokeAwardAction, updateAwardAction, updateRequirementAction } from '@/app/actions/awards';
import AwardImage from '@/app/components/AwardImage';
import CertificateInput from '@/app/components/CertificateInput';
import { Dialog, ErrorBanner, Field, FlagBadge, Select, StateCard, SubmitLabel } from '@/app/components/ui';
import { TIERS, TIER_LABEL, isTier } from '@/lib/awards/tiers';
import { CATEGORY_LABEL, DIVISION_CATEGORIES, JUNIOR_HINT, kindFor, type AwardCategory } from '@/lib/awards/categories';
import type { AwardKind, AwardList, AwardRecipient, GiveCandidate } from '@/lib/server/awards/service';
import type { HeldRow, ProposalRow, RequirementRow } from '@/lib/server/awards/proposals';
import { isFoundersAward } from '@/lib/awards/founder';
import { PRESIDENT_REQUIREMENTS, isPresidentsAward, type CheckItem } from '@/lib/awards/president';

type Props = { division: 'senior' | 'junior' | 'both'; awards: AwardList; recipients: AwardRecipient[]; candidates: GiveCandidate[]; sections: { id: number; name: string }[]; requirements: RequirementRow[]; proposals: ProposalRow[]; isSenior: boolean; held: HeldRow[]; president: CheckItem[] | null; canManage: boolean; approver: 'officer' | 'captain' | null };
type AwardForm = { id: number | null; name: string; description: string; category: AwardCategory; kind: 'target' | 'achievement'; sectionId: string; verified: string; tiered: boolean };
const KIND_LABEL: Record<AwardKind, string> = { target: 'Target Award', achievement: 'Achievement Award', specialised: 'Specialised Award' };
const LEVEL_LABEL = { basic: 'Basic', advanced: 'Advanced', target: 'Target', bronze: 'Bronze', silver: 'Silver', gold: 'Gold' } as const;
type GiveForm = { awardId: string; level: string; awardedOn: string; note: string; userIds: string[]; search: string };

/** 成就奖有 Basic / Advanced；Target 和专项奖只有一份条件（存在 'target' 下） */
const levelsOf = (kind?: AwardKind, tiered = false) => (kind === 'achievement' ? ['basic', 'advanced'] : kind === 'specialised' && tiered ? [...TIERS] : ['target']) as (keyof typeof LEVEL_LABEL)[];
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export default function AwardsView({ division: allowed, awards: allAwards, recipients, candidates, sections, requirements, proposals, isSenior, held, president, canManage, approver }: Props) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [awardForm, setAwardForm] = useState<AwardForm | null>(null);
  const [giveForm, setGiveForm] = useState<GiveForm | null>(null);
  const [revoking, setRevoking] = useState<AwardRecipient | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const [division, setDivision] = useState<'senior' | 'junior'>(allowed === 'junior' ? 'junior' : 'senior');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [sectionTab, setSectionTab] = useState<AwardCategory>(allowed === 'junior' ? 'level' : 'compulsory');
  // 当前组别（Senior / Junior）的奖项和分类；下面所有清单、统计、搜索都只看这一组
  const awards = useMemo(() => allAwards.filter((a) => a.division === division), [allAwards, division]);
  const cats = DIVISION_CATEGORIES[division];
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const levelAwards = q
    ? awards.filter((a) => `${a.name} ${a.description ?? ''}`.toLowerCase().includes(q))
    : awards.filter((a) => a.category === sectionTab);
  const selected = levelAwards.find((a) => a.id === selectedId) ?? null;
  const activeAwards = awards.filter((a) => a.isActive);
  const byAward = useMemo(() => {
    const m = new Map<number, AwardRecipient[]>();
    for (const r of recipients) m.set(r.awardId, [...(m.get(r.awardId) ?? []), r]);
    return m;
  }, [recipients]);
  const giveAwardObj = giveForm ? awards.find((a) => String(a.id) === giveForm.awardId) : undefined;
  const results = useMemo(() => {
    if (!giveForm) return [];
    const q = giveForm.search.trim().toLowerCase();
    const sec = awards.find((a) => String(a.id) === giveForm.awardId)?.sectionId ?? null;
    return candidates.filter((c) => (sec === null || c.sectionId === sec) && (!q || c.fullName.toLowerCase().includes(q))).slice(0, 100);
  }, [candidates, giveForm, awards]);

  // 申请 / 审批 / 达标条件
  const [propose, setPropose] = useState<{ awardId: number; level: 'basic' | 'advanced'; ticked: number[]; note: string; certificate?: File | null } | null>(null);
  const [rejecting, setRejecting] = useState<ProposalRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [reqAward, setReqAward] = useState<number | null>(null);
  const [reqText, setReqText] = useState<Record<string, string>>({ basic: '', advanced: '', target: '' });
  const reqsOf = (awardId: number, level: string, activeOnly = true) => requirements.filter((x) => x.awardId === awardId && x.level === level && (!activeOnly || x.isActive));
  const hasTarget = held.some((h) => h.kind === 'target');
  const holds = (awardId: number, level: string) => held.some((h) => h.awardId === awardId && h.level === level);
  const pendingFor = (awardId: number, level: string) => proposals.some((x) => x.status === 'pending' && x.awardId === awardId && x.level === level && !canManage);
  /** 返回不能申请的原因；null = 可以申请 */
  const blockReason = (a: AwardList[number], level: 'basic' | 'advanced'): string | null => {
    if (holds(a.id, level)) return 'Already achieved';
    if (!hasTarget) return 'Earn the Target Award first';
    if (level === 'advanced' && !holds(a.id, 'basic')) return 'Needs Basic first';
    if (pendingFor(a.id, level)) return 'Proposal pending';
    return null;
  };
  const [notice, setNotice] = useState<string | null>(null);
  const sendPresident = (awardId: number) =>
    start(async () => { reset(); const res = await proposeAwardAction({ awardId, level: 'target', requirementIds: [], note: '' }); if (!res.ok) setError(res.message ?? 'Something went wrong.'); else { setNotice('Proposal sent. Your officer in charge approves first, then the Captain.'); router.refresh(); } });
  const sendPropose = () =>
    start(async () => {
      if (!propose) return;
      const upload = propose.certificate ? new FormData() : undefined;
      if (propose.certificate) upload!.set('certificate', propose.certificate);
      const res = await proposeAwardAction({ awardId: propose.awardId, level: propose.level, requirementIds: propose.ticked, note: propose.note }, upload);
      finish(res, () => { setPropose(null); setNotice('Proposal sent. Your officer in charge approves first, then the Captain.'); });
    });
  const decide = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      reset();
      const res = await fn();
      if (!res.ok) setError(res.message ?? 'Something went wrong.');
      else router.refresh();
    });
  const sendReject = () =>
    start(async () => {
      if (!rejecting) return;
      const res = await rejectProposalAction(rejecting.id, rejectReason);
      finish(res, () => setRejecting(null));
    });
  const addRequirement = (awardId: number, level: string) =>
    start(async () => {
      reset();
      const res = await createRequirementAction({ awardId, level, text: reqText[level] });
      if (!res.ok) { setError(res.fieldErrors?.text ?? res.message ?? 'Something went wrong.'); return; }
      setReqText((t) => ({ ...t, [level]: '' }));
      router.refresh();
    });

  const reset = () => { setError(null); setFields({}); };
  const finish = (res: { ok: boolean; message?: string; fieldErrors?: Record<string, string> }, close: () => void) => {
    if (!res.ok) { setError(Object.values(res.fieldErrors ?? {})[0] ?? res.message ?? 'Something went wrong.'); setFields(res.fieldErrors ?? {}); return; }
    close();
    router.refresh();
  };

  const saveAward = () =>
    start(async () => {
      if (!awardForm) return;
      const { id, name, description, category, kind, sectionId, verified, tiered } = awardForm;
      const sid = sectionId ? Number(sectionId) : null;
      const res = id === null ? await createAwardAction({ name, description, category, kind, sectionId: sid, officerVerified: verified === 'yes', tiered, division }) : await updateAwardAction(id, { name, description, category, kind, sectionId: sid, officerVerified: verified === 'yes', tiered });
      finish(res, () => setAwardForm(null));
    });
  const toggleActive = (a: AwardList[number]) =>
    start(async () => {
      reset();
      const res = await updateAwardAction(a.id, { isActive: !a.isActive });
      if (!res.ok) setError(res.message);
      else router.refresh();
    });
  const give = () =>
    start(async () => {
      if (!giveForm) return;
      const res = await giveAwardAction({ awardId: Number(giveForm.awardId), userIds: giveForm.userIds, awardedOn: giveForm.awardedOn, note: giveForm.note, level: giveAwardObj?.kind === 'achievement' || giveAwardObj?.tiered ? giveForm.level : undefined });
      finish(res, () => setGiveForm(null));
    });
  const revoke = () =>
    start(async () => {
      if (!revoking) return;
      const res = await revokeAwardAction(revoking.id, reason);
      finish(res, () => setRevoking(null));
    });

  const openGive = (awardId?: number) => {
    reset();
    setGiveForm({ awardId: awardId ? String(awardId) : '', level: 'basic', awardedOn: today(), note: '', userIds: [], search: '' });
  };
  const toggleUser = (id: string) =>
    setGiveForm((f) => f && { ...f, userIds: f.userIds.includes(id) ? f.userIds.filter((u) => u !== id) : [...f.userIds, id] });

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h1 className="text-xl md:text-2xl font-bold tracking-tight">Awards</h1>
          <p className="text-sm text-muted">Badges and awards given to members.</p>
        </div>
        {canManage && (
          <div className="flex gap-2 max-md:w-full">
            <button className="btn-secondary max-md:flex-1" onClick={() => { reset(); setAwardForm({ id: null, name: '', description: '', category: sectionTab, kind: awards.some((a) => a.kind === 'target') ? 'achievement' : 'target', sectionId: '', verified: 'no', tiered: false }); }}><FontAwesomeIcon icon={faPlus} /> New award</button>
            {activeAwards.length > 0 && candidates.length > 0 && <Link href="/awards/give" className="btn-primary max-md:flex-1"><FontAwesomeIcon icon={faTrophy} /> Give award</Link>}
          </div>
        )}
      </div>

      {allowed === 'both' && <div role="tablist" aria-label="Division" className="flex gap-2 mb-4">
        {(['senior', 'junior'] as const).map((d) => (
          <button key={d} role="tab" aria-selected={division === d} className={division === d ? 'btn-primary' : 'btn-secondary'} onClick={() => { setDivision(d); setSectionTab(DIVISION_CATEGORIES[d][d === 'senior' ? 2 : 0]); setSelectedId(null); setQuery(''); }}>{d === 'senior' ? 'Senior section' : 'Junior section'}</button>
        ))}
      </div>}

      {notice && <p role="status" className="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">{notice}</p>}
      {error && !awardForm && !giveForm && !revoking && !propose && !rejecting && reqAward === null && <div className="mb-3"><ErrorBanner message={error} /></div>}

      {awards.length === 0 ? (
        <StateCard icon={faAward} title="No awards yet" text={canManage ? 'Create the first award to start recognising members.' : 'Officers can create awards here.'} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <input type="search" className="w-full sm:max-w-sm rounded-lg border border-line bg-surface px-3 min-h-10" placeholder="Search all awards..." aria-label="Search all awards" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={60} />
            <select
              className="rounded-lg border border-line bg-surface px-3 min-h-10 max-w-full sm:w-64"
              aria-label="Jump to an award"
              value={selectedId ?? ''}
              onChange={(e) => {
                const id = e.target.value ? Number(e.target.value) : null;
                const a = awards.find((x) => x.id === id);
                setQuery('');
                if (a) setSectionTab(a.category);
                setSelectedId(id);
              }}
            >
              <option value="">All awards</option>
              {cats.map((c) => {
                const items = awards.filter((a) => a.category === c);
                return items.length === 0 ? null : (
                  <optgroup key={c} label={CATEGORY_LABEL[c].title}>
                    {items.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isActive ? '' : ' (inactive)'}</option>)}
                  </optgroup>
                );
              })}
            </select>
          </div>
          <div role="tablist" aria-label="Award category" className={`flex flex-wrap gap-2 mb-2 ${q ? 'hidden' : ''}`}>
            {cats.map((c) => {
              const n = awards.filter((a) => a.category === c).length;
              return (
                <button key={c} role="tab" aria-selected={sectionTab === c} className={sectionTab === c ? 'btn-primary' : 'btn-secondary'} onClick={() => { setSectionTab(c); setSelectedId(null); }}>
                  {CATEGORY_LABEL[c].tab} <span className="opacity-70">({n})</span>
                </button>
              );
            })}
          </div>
          {!q && <p className="text-sm text-muted mb-3">{division === 'junior' ? JUNIOR_HINT[sectionTab] ?? CATEGORY_LABEL[sectionTab].hint : CATEGORY_LABEL[sectionTab].hint}</p>}
          {levelAwards.length === 0 && <p className="text-sm text-muted mb-8">{q ? `No awards match "${query.trim()}".` : 'No awards in this section yet.'}</p>}
          <div className="mb-8 flex flex-col gap-5">
            {cats.map((c) => {
              const g = { key: c, label: CATEGORY_LABEL[c].title };
              const items = levelAwards.filter((a) => a.category === c);
              if (items.length === 0) return null;
              return (
                <section key={g.key} aria-label={g.label}>
                  {q && <h2 className="text-sm font-semibold text-fg-2 mb-2">{g.label}</h2>}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((a) => (
                    <div key={a.id} className={`card p-4 flex flex-col gap-2 ${a.isActive ? '' : 'opacity-60'} ${selectedId === a.id ? 'ring-2 ring-amber-400' : ''}`}>
                        {a.officerVerified ? (
                  <Link href={`/awards/${a.id}`} className="flex items-start gap-3 text-left w-full" aria-label={`Open ${a.name} details`}>
                          <AwardImage name={a.name} />
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold break-words">{a.name}</p>
                            <p className="text-xs text-muted">{a.kind === 'achievement' ? `Basic ${a.basic} · Advanced ${a.advanced}` : a.tiered ? `Bronze ${a.bronze} · Silver ${a.silver} · Gold ${a.gold}` : `${a.given} given`}{a.sectionName ? ` · ${a.sectionName} only` : ''}{q ? ` · ${CATEGORY_LABEL[a.category].title}` : ''}</p>
                          </div>
                          {!a.isActive && <FlagBadge>Inactive</FlagBadge>}
                        </Link>
                ) : (
                <button type="button" aria-pressed={selectedId === a.id} className="flex items-start gap-3 text-left w-full" onClick={() => setSelectedId(selectedId === a.id ? null : a.id)}>
                          <AwardImage name={a.name} />
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold break-words">{a.name}</p>
                            <p className="text-xs text-muted">{a.kind === 'achievement' ? `Basic ${a.basic} · Advanced ${a.advanced}` : a.tiered ? `Bronze ${a.bronze} · Silver ${a.silver} · Gold ${a.gold}` : `${a.given} given`}{a.sectionName ? ` · ${a.sectionName} only` : ''}{q ? ` · ${CATEGORY_LABEL[a.category].title}` : ''}</p>
                          </div>
                          {!a.isActive && <FlagBadge>Inactive</FlagBadge>}
                        </button>
                )}
                        {a.description && <p className="text-sm text-fg-2 break-words">{a.description}</p>}
                        {!a.officerVerified && <Link href={`/awards/${a.id}`} className="text-sm underline text-fg-2 hover:text-fg">View details</Link>}
                        {canManage && (
                          <div className="flex flex-wrap gap-2 mt-auto pt-2">
                            {a.isActive && candidates.length > 0 && <Link className="btn-secondary" href={`/awards/give/${a.id}`}><FontAwesomeIcon icon={faTrophy} /> Give</Link>}
                            <button className="btn-secondary" onClick={() => { reset(); setAwardForm({ id: a.id, name: a.name, description: a.description ?? '', category: a.category, kind: a.kind === 'target' ? 'target' : 'achievement', sectionId: a.sectionId ? String(a.sectionId) : '', verified: a.officerVerified ? 'yes' : 'no', tiered: a.tiered }); }}><FontAwesomeIcon icon={faPen} /> Edit</button>
                            <button className="btn-secondary" disabled={busy} onClick={() => toggleActive(a)}>{a.isActive ? 'Deactivate' : 'Reactivate'}</button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>

          {selected?.officerVerified && <p className="mb-6 text-sm text-fg-2"><Link className="underline" href={`/awards/${selected.id}`}>Open the {selected.name} detail page</Link> to see requirements and progress.</p>}
          {selected && isPresidentsAward(selected.name) && (
            <section aria-label="Requirements" className="card p-4 mb-6">
              <h2 className="text-lg font-semibold mb-1">{selected.name} requirements</h2>
              {president && <p className="text-xs text-muted mb-3">Checked automatically against your profile and the awards you hold.</p>}
              <ol className="text-sm text-fg-2 space-y-2">
                {(president ?? PRESIDENT_REQUIREMENTS.map((t) => ({ label: t, ok: false, detail: '' }))).map((c, i) => (
                  <li key={c.label} className={`flex items-start gap-3 rounded-lg border px-3 py-2 ${president ? (c.ok ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-line bg-surface') : 'border-line bg-surface'}`}>
                    {president ? <span aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 rounded-full grid place-items-center text-xs ${c.ok ? 'bg-emerald-500 text-white' : 'border border-line text-muted'}`}>{c.ok ? <FontAwesomeIcon icon={faCheck} /> : '✕'}</span> : <span className="w-5 shrink-0 text-muted">{i + 1}.</span>}
                    <span className="flex-1 break-words">{c.label}{president && <span className="block text-xs text-muted">{c.detail}<span className="sr-only">{c.ok ? ' (met)' : ' (not met)'}</span></span>}</span>
                  </li>
                ))}
              </ol>
              {president && (() => {
                const unmet = president.filter((c) => !c.ok).length;
                const held1 = held.some((h) => h.awardId === selected.id);
                const pend = proposals.some((x) => x.status === 'pending' && x.awardId === selected.id && !canManage);
                const why = held1 ? 'Already achieved' : pend ? 'Proposal pending' : unmet ? `${unmet} requirement(s) not met yet` : null;
                return (
                  <div className="mt-3">
                    <button className="btn-primary" disabled={busy || !!why || !selected.isActive} onClick={() => sendPresident(selected.id)}>Propose {selected.name}</button>
                    {why && <p className="text-xs text-muted mt-1">{why}</p>}
                  </div>
                );
              })()}
            </section>
          )}
          {selected && !selected.officerVerified && (
            <section aria-label="Requirements" className="card p-4 mb-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="text-lg font-semibold">{selected.name} requirements</h2>
                {canManage && <button className="btn-secondary" onClick={() => { reset(); setReqAward(selected.id); }}><FontAwesomeIcon icon={faPen} /> Edit requirements</button>}
              </div>
              <div className={`grid gap-4 ${levelsOf(selected.kind, selected.tiered).length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
                {levelsOf(selected.kind, selected.tiered).map((lv) => {
                  const list = reqsOf(selected.id, lv);
                  const why = isSenior ? (lv === 'basic' || lv === 'advanced' ? blockReason(selected, lv) : null) : 'x';
                  return (
                    <div key={lv}>
                      {lv !== 'target' && <p className="text-sm font-medium mb-1">{LEVEL_LABEL[lv]} level</p>}
                      {list.length === 0 ? <p className="text-sm text-muted">No requirements set yet.</p> : (
                        <ol className="text-sm text-fg-2 space-y-2">{list.map((x, i) => <li key={x.id} className="flex items-start gap-3 rounded-lg border border-line bg-surface px-3 py-2"><span className="w-5 shrink-0 text-muted">{i + 1}.</span><span className="break-words">{x.text}</span></li>)}</ol>
                      )}
                      {isSenior && !selected.officerVerified && (lv === 'basic' || lv === 'advanced') && (
                        <div className="mt-3">
                          <button className="btn-primary" disabled={!!why || !selected.isActive} onClick={() => { reset(); setPropose({ awardId: selected.id, level: lv, ticked: [], note: '' }); }}>Propose {LEVEL_LABEL[lv]}</button>
                          {why && <p className="text-xs text-muted mt-1">{why}</p>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {canManage && (
            <>
          <h2 className="text-lg font-semibold mb-3">{selected ? `Recipients of ${selected.name}` : 'Recipients'}</h2>
          {!selected ? (
            <StateCard icon={faTrophy} title="Select an award" text="Click an award above to see who received it." />
          ) : (byAward.get(selected.id) ?? []).length === 0 ? (
            <StateCard icon={faTrophy} title="No recipients yet" text="Nobody has received this award yet." />
          ) : (
            <ul className="card divide-y divide-line">
              {(byAward.get(selected.id) ?? []).map((r) => (
                <li key={r.id} className="p-3 md:p-4 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium break-words">{r.fullName}</p>
                    <p className="text-xs text-muted">{[r.sectionName, r.rankName].filter(Boolean).join(' · ')}</p>
                  </div>
                  <p className="text-sm text-muted">{r.level ? `${LEVEL_LABEL[r.level as keyof typeof LEVEL_LABEL]} · ` : ''}{r.awardedOn}</p>
                  {r.note && <p className="text-sm text-fg-2 basis-full break-words">{r.note}</p>}
                  {canManage && <button className="btn-secondary" aria-label={`Revoke ${r.awardName} from ${r.fullName}`} onClick={() => { reset(); setReason(''); setRevoking(r); }}><FontAwesomeIcon icon={faBan} /> Revoke</button>}
                </li>
              ))}
            </ul>
          )}
            </>
          )}

          {(canManage || isSenior) && (
            <section aria-label="Proposals" className="mt-8">
              <h2 className="text-lg font-semibold mb-3">{canManage ? 'Award proposals' : 'My proposals'}</h2>
              {proposals.length === 0 ? (
                <StateCard icon={faAward} title="No proposals" text={canManage ? 'Seniors\' proposals will appear here for approval.' : 'Select an achievement award above and propose its Basic level to get started.'} />
              ) : (
                <ul className="card divide-y divide-line">
                  {proposals.map((x) => (
                    <li key={x.id} className="p-3 md:p-4 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium break-words">{canManage && <><Link href={`/awards/${x.awardId}/member/${x.userId}`} className="underline decoration-dotted underline-offset-2 hover:text-violet-300">{x.fullName}</Link>{' · '}</>}{x.awardName}{(isPresidentsAward(x.awardName) || isFoundersAward(x.awardName)) ? '' : ` · ${LEVEL_LABEL[x.level as keyof typeof LEVEL_LABEL]}`}</p>
                        <p className="text-xs text-muted">{x.createdAt.slice(0, 10)}{x.note ? ` · ${x.note}` : ''}{x.decisionNote ? ` · ${x.decisionNote}` : ''}</p>
                        {x.hasCertificate && <a href={`/awards/certificate/${x.id}`} target="_blank" rel="noopener" className="text-sm underline underline-offset-2 hover:text-violet-300">View certificate</a>}
                      </div>
                      <FlagBadge>{x.status === 'pending' ? (x.officerApprovedAt ? 'awaiting Captain' : 'awaiting officer') : x.status}</FlagBadge>
                      {x.status === 'pending' && canManage && approver === (x.officerApprovedAt ? 'captain' : 'officer') && (
                        <>
                          <button className="btn-primary" disabled={busy} onClick={() => decide(() => approveProposalAction(x.id, ''))}>{approver === 'officer' ? 'Approve (step 1)' : 'Final approve'}</button>
                          <button className="btn-secondary" disabled={busy} onClick={() => { reset(); setRejectReason(''); setRejecting(x); }}>Reject</button>
                        </>
                      )}
                      {x.status === 'pending' && !canManage && <button className="btn-secondary" disabled={busy} onClick={() => decide(() => cancelProposalAction(x.id))}>Cancel</button>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      <Dialog
        open={!!propose}
        onClose={() => setPropose(null)}
        title={propose ? `Propose ${LEVEL_LABEL[propose.level]} level` : 'Propose'}
        pending={busy}
        footer={<>
          <button className="btn-secondary" disabled={busy} onClick={() => setPropose(null)}>Cancel</button>
          <button className="btn-primary" disabled={busy} onClick={sendPropose}><SubmitLabel pending={busy} idle="Submit proposal" busy="Submitting..." /></button>
        </>}
      >
        {propose && (
          <div className="flex flex-col gap-4">
            <ErrorBanner message={error} />
            <p className="text-sm text-fg-2">Tick each requirement you have completed. Proof documents can be added later.</p>
            {reqsOf(propose.awardId, propose.level).length === 0 && <p className="text-sm text-muted">This level has no requirements yet.</p>}
            <ul className="flex flex-col gap-1">
              {reqsOf(propose.awardId, propose.level).map((x) => (
                <li key={x.id}>
                  <label className="flex items-start gap-3 min-h-11 py-1 cursor-pointer">
                    <input type="checkbox" className="mt-1" checked={propose.ticked.includes(x.id)} onChange={() => setPropose({ ...propose, ticked: propose.ticked.includes(x.id) ? propose.ticked.filter((i) => i !== x.id) : [...propose.ticked, x.id] })} />
                    <span className="break-words">{x.text}</span>
                  </label>
                </li>
              ))}
            </ul>
            {fields.requirementIds && <p className="text-sm text-red-300">{fields.requirementIds}</p>}
            <Field label="Note (optional)" name="note" value={propose.note} onChange={(v) => setPropose({ ...propose, note: v })} error={fields.note} maxLength={300} onPage />
            <CertificateInput error={fields.certificate} onChange={(certificate) => setPropose((s) => s && { ...s, certificate })} />
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!rejecting}
        onClose={() => setRejecting(null)}
        title="Reject proposal"
        danger
        pending={busy}
        body={rejecting && <>Reject <strong>{rejecting.fullName}</strong>&apos;s proposal for <strong>{rejecting.awardName}</strong>{(isPresidentsAward(rejecting.awardName) || isFoundersAward(rejecting.awardName)) ? '' : ` (${LEVEL_LABEL[rejecting.level as keyof typeof LEVEL_LABEL]})`}?</>}
        footer={<>
          <button className="btn-secondary" disabled={busy} onClick={() => setRejecting(null)}>Cancel</button>
          <button className="btn-danger" disabled={busy} onClick={sendReject}><SubmitLabel pending={busy} idle="Reject" busy="Rejecting..." /></button>
        </>}
      >
        <div className="flex flex-col gap-4">
          <ErrorBanner message={error} />
          <Field label="Reason" name="reason" value={rejectReason} onChange={setRejectReason} error={fields.reason} required textarea maxLength={300} onPage />
        </div>
      </Dialog>

      <Dialog
        open={reqAward !== null}
        onClose={() => setReqAward(null)}
        title="Edit requirements"
        pending={busy}
        footer={<button className="btn-secondary" onClick={() => setReqAward(null)}>Done</button>}
      >
        {reqAward !== null && (
          <div className="flex flex-col gap-5">
            <ErrorBanner message={error} />
            {levelsOf(awards.find((a) => a.id === reqAward)?.kind, awards.find((a) => a.id === reqAward)?.tiered).map((lv) => (
              <div key={lv}>
                {lv !== 'target' && <p className="text-sm font-medium mb-2">{LEVEL_LABEL[lv]} level</p>}
                <ul className="divide-y divide-line rounded-lg border border-line mb-2">
                  {reqsOf(reqAward, lv, false).map((x) => (
                    <li key={x.id} className={`flex items-center gap-2 px-3 py-2 ${x.isActive ? '' : 'opacity-50'}`}>
                      <span className="flex-1 text-sm break-words">{x.text}</span>
                      <button className="btn-secondary" disabled={busy} onClick={() => decide(() => updateRequirementAction(x.id, { isActive: !x.isActive }))}>{x.isActive ? 'Remove' : 'Restore'}</button>
                    </li>
                  ))}
                  {reqsOf(reqAward, lv, false).length === 0 && <li className="px-3 py-2 text-sm text-muted">None yet.</li>}
                </ul>
                <div className="flex gap-2">
                  <input className="flex-1 rounded-lg border border-line bg-surface px-3 min-h-10" placeholder="New requirement" aria-label={`New ${lv} requirement`} maxLength={200} value={reqText[lv] ?? ''} onChange={(e) => setReqText((t) => ({ ...t, [lv]: e.target.value }))} />
                  <button className="btn-primary" disabled={busy || !(reqText[lv] ?? '').trim()} onClick={() => addRequirement(reqAward, lv)}>Add</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!awardForm}
        onClose={() => setAwardForm(null)}
        title={awardForm?.id === null ? 'New award' : 'Edit award'}
        pending={busy}
        footer={<>
          <button className="btn-secondary" disabled={busy} onClick={() => setAwardForm(null)}>Cancel</button>
          <button className="btn-primary" disabled={busy} onClick={saveAward}><SubmitLabel pending={busy} idle="Save" busy="Saving..." /></button>
        </>}
      >
        {awardForm && (
          <div className="flex flex-col gap-4">
            <ErrorBanner message={error} />
            <Field label="Name" name="name" value={awardForm.name} onChange={(v) => setAwardForm({ ...awardForm, name: v })} error={fields.name} required maxLength={60} onPage />
            <Select label="Category" name="category" value={awardForm.category} onChange={(v) => setAwardForm({ ...awardForm, category: v as AwardCategory })} options={cats.map((c) => ({ value: c, label: c === 'compulsory' ? CATEGORY_LABEL[c].title : `${CATEGORY_LABEL[c].title} · ${KIND_LABEL[kindFor(c)]}` }))} error={fields.category} required onPage />
            {awardForm.category === 'compulsory' && <Select label="Type" name="kind" value={awardForm.kind} onChange={(v) => setAwardForm({ ...awardForm, kind: v === 'target' ? 'target' : 'achievement' })} options={[...(awards.some((x) => x.kind === 'target' && x.id !== awardForm.id) ? [] : [{ value: 'target', label: 'Target Award (Basic only, only one)' }]), { value: 'achievement', label: 'Achievement Award (Basic + Advanced)' }]} error={fields.kind} required onPage />}
            {kindFor(awardForm.category, awardForm.kind) === 'achievement' && <Select label="Requirements" name="verified" value={awardForm.verified} onChange={(v) => setAwardForm({ ...awardForm, verified: v })} options={[{ value: 'no', label: 'Seniors propose, officers approve' }, { value: 'yes', label: 'Officers tick requirements (has a detail page)' }]} onPage />}
            {kindFor(awardForm.category, awardForm.kind) === 'specialised' && <Select label="Levels" name="tiered" value={awardForm.tiered ? 'yes' : 'no'} onChange={(v) => setAwardForm({ ...awardForm, tiered: v === 'yes' })} options={[{ value: 'no', label: 'No levels' }, { value: 'yes', label: 'Bronze, Silver and Gold' }]} error={fields.tiered} onPage />}
            <Select label="Eligible section" name="sectionId" value={awardForm.sectionId} onChange={(v) => setAwardForm({ ...awardForm, sectionId: v })} options={[{ value: '', label: 'Any section (not officers)' }, ...sections.map((s) => ({ value: String(s.id), label: s.name }))]} error={fields.sectionId} onPage />
            <Field label="Description" name="description" value={awardForm.description} onChange={(v) => setAwardForm({ ...awardForm, description: v })} error={fields.description} textarea maxLength={300} onPage />
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!giveForm}
        onClose={() => setGiveForm(null)}
        title="Give award"
        pending={busy}
        footer={<>
          <button className="btn-secondary" disabled={busy} onClick={() => setGiveForm(null)}>Cancel</button>
          <button className="btn-primary" disabled={busy || !giveForm?.userIds.length} onClick={give}><SubmitLabel pending={busy} idle={`Give to ${giveForm?.userIds.length ?? 0} member(s)`} busy="Saving..." /></button>
        </>}
      >
        {giveForm && (
          <div className="flex flex-col gap-4">
            <ErrorBanner message={error} />
            <Select label="Award" name="awardId" value={giveForm.awardId} onChange={(v) => setGiveForm({ ...giveForm, awardId: v, userIds: [], level: awards.find((x) => String(x.id) === v)?.tiered ? 'bronze' : 'basic' })} options={activeAwards.map((a) => ({ value: String(a.id), label: a.name }))} error={fields.awardId} required onPage />
            {giveAwardObj?.kind === 'achievement' && (
              <Select label="Level" name="level" value={giveForm.level} onChange={(v) => setGiveForm({ ...giveForm, level: v })} options={[{ value: 'basic', label: 'Basic' }, { value: 'advanced', label: 'Advanced (needs Basic first)' }]} error={fields.level} required onPage />
            )}
            {giveAwardObj?.tiered && (
              <Select label="Level" name="level" value={giveForm.level} onChange={(v) => setGiveForm({ ...giveForm, level: isTier(v) ? v : 'bronze' })} options={TIERS.map((t) => ({ value: t, label: TIER_LABEL[t] }))} error={fields.level} required onPage />
            )}
            {giveAwardObj?.kind === 'achievement' && <p className="text-xs text-muted -mt-2">Members must have earned the Target Award first.</p>}
            <Field label="Date" name="awardedOn" type="date" value={giveForm.awardedOn} onChange={(v) => setGiveForm({ ...giveForm, awardedOn: v })} error={fields.awardedOn} required onPage />
            <Field label="Note (optional)" name="note" value={giveForm.note} onChange={(v) => setGiveForm({ ...giveForm, note: v })} error={fields.note} maxLength={300} onPage />
            <div>
              <Field label="Search members" name="search" value={giveForm.search} onChange={(v) => setGiveForm({ ...giveForm, search: v })} onPage />
              <ul className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-line divide-y divide-line" aria-label="Members">
                {results.map((c) => (
                  <li key={c.id}>
                    <label className="flex items-center gap-3 px-3 min-h-11 cursor-pointer hover:bg-subtle">
                      <input type="checkbox" checked={giveForm.userIds.includes(c.id)} onChange={() => toggleUser(c.id)} />
                      <span className="flex-1 break-words">{c.fullName}</span>
                      <span className="text-xs text-muted">{c.sectionName}</span>
                    </label>
                  </li>
                ))}
                {results.length === 0 && <li className="px-3 py-3 text-sm text-muted">No members found.</li>}
              </ul>
              {fields.userIds && <p className="text-sm text-red-300 mt-1">{fields.userIds}</p>}
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title="Revoke award"
        danger
        pending={busy}
        body={revoking && <>Take <strong>{revoking.awardName}{revoking.level ? ` (${LEVEL_LABEL[revoking.level as keyof typeof LEVEL_LABEL]})` : ''}</strong> back from <strong>{revoking.fullName}</strong>? The record is kept in the audit log.</>}
        footer={<>
          <button className="btn-secondary" disabled={busy} onClick={() => setRevoking(null)}>Cancel</button>
          <button className="btn-danger" disabled={busy} onClick={revoke}><SubmitLabel pending={busy} idle="Revoke" busy="Revoking..." /></button>
        </>}
      >
        <div className="flex flex-col gap-4">
          <ErrorBanner message={error} />
          <Field label="Reason" name="reason" value={reason} onChange={setReason} error={fields.reason} required textarea maxLength={300} onPage />
        </div>
      </Dialog>
    </div>
  );
}
