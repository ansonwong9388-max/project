'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward, faBan, faCheck, faTrophy } from '@fortawesome/free-solid-svg-icons';
import { proposeAwardAction, createRequirementAction, giveAwardAction, revokeAwardAction, setRequirementDoneAction, updateRequirementAction } from '@/app/actions/awards';
import AwardImage from '@/app/components/AwardImage';
import CertificateInput from '@/app/components/CertificateInput';
import { Dialog, ErrorBanner, Field, FlagBadge, StateCard, SubmitLabel } from '@/app/components/ui';
import { CATEGORY_LABEL } from '@/lib/awards/categories';
import { TIERS } from '@/lib/awards/tiers';
import type { AwardDetail } from '@/lib/server/awards/service';
import type { RequirementRow } from '@/lib/server/awards/proposals';
import { PRESIDENT_REQUIREMENTS, isPresidentsAward, type CheckItem } from '@/lib/awards/president';

type Recipient = AwardDetail['recipients'][number];
type Stage = AwardDetail['stages'][number];
type StageKey = Stage['key'];
const KIND_LABEL = { target: 'Target Award', achievement: 'Achievement Award', specialised: 'Specialised Award' } as const;
const LEVEL_LABEL = { target: 'Target', basic: 'Basic', advanced: 'Advanced', bronze: 'Bronze', silver: 'Silver', gold: 'Gold' } as const;
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export default function AwardDetailView({ data, canManage, canTick, requirements, progress, propose, checklist }: { checklist: CheckItem[] | null; propose: { level: 'target' | 'basic' | 'advanced'; why: string | null }[] | null; data: AwardDetail; canManage: boolean; canTick: boolean; requirements: RequirementRow[]; progress: { userId: string; requirementId: number }[] }) {
  const { award, recipients, stages, eligibleCount, earnedCount, earnedByLevel } = data;
  const isTarget = award.kind === 'target';
  const isSpecialised = award.kind === 'specialised';
  const levels: StageKey[] = isTarget ? ['target'] : isSpecialised ? (award.tiered ? [...TIERS] : ['target']) : ['basic', 'advanced'];
  const router = useRouter();
  const [busy, start] = useTransition();
  const [tab, setTab] = useState<'earned' | StageKey>('earned');
  const [give, setGive] = useState<{ level: StageKey; ids: string[]; date: string; note: string; search: string } | null>(null);
  const [revoking, setRevoking] = useState<Recipient | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [editReqs, setEditReqs] = useState(false);
  const [newReq, setNewReq] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState<{ id: string; name: string; level: StageKey } | null>(null);

  const reqsOf = (lv: string, activeOnly = true) => requirements.filter((x) => x.level === lv && (!activeOnly || x.isActive));
  const doneCount = (userId: string, lv: string) => progress.filter((p) => p.userId === userId && reqsOf(lv).some((x) => x.id === p.requirementId)).length;
  const isDone = (userId: string, reqId: number) => progress.some((p) => p.userId === userId && p.requirementId === reqId);
  const refreshed = (res: { ok: boolean; message?: string; fieldErrors?: Record<string, string> }) => {
    if (!res.ok) { setError(res.fieldErrors?.text ?? res.message ?? 'Something went wrong.'); return false; }
    router.refresh();
    return true;
  };
  const addReq = (lv: string) =>
    start(async () => {
      setError(null);
      if (refreshed(await createRequirementAction({ awardId: award.id, level: lv, text: newReq[lv] ?? '' }))) setNewReq((t) => ({ ...t, [lv]: '' }));
    });
  const toggleReq = (x: RequirementRow) =>
    start(async () => { setError(null); refreshed(await updateRequirementAction(x.id, { isActive: !x.isActive })); });
  const [proposing, setProposing] = useState<{ level: 'target' | 'basic' | 'advanced'; ticked: number[]; note: string; certificate?: File | null } | null>(null);
  const [sent, setSent] = useState<string[]>([]);
  const sendPropose = (p: { level: 'target' | 'basic' | 'advanced'; ticked: number[]; note: string; certificate?: File | null }) =>
    start(async () => {
      setError(null); setFields({});
      const upload = p.certificate ? new FormData() : undefined;
      if (p.certificate) upload!.set('certificate', p.certificate);
      const res = await proposeAwardAction({ awardId: award.id, level: p.level, requirementIds: p.ticked, note: p.note }, upload);
      if (!res.ok) { setError(Object.values(res.fieldErrors ?? {})[0] ?? res.message ?? 'Something went wrong.'); setFields(res.fieldErrors ?? {}); return; }
      setSent((l) => [...l, p.level]); setProposing(null); router.refresh();
    });
  const tick = (userId: string, requirementId: number, done: boolean) =>
    start(async () => { setError(null); refreshed(await setRequirementDoneAction({ userId, requirementId, done })); });

  const finish = (res: { ok: boolean; message?: string; fieldErrors?: Record<string, string> }, close: () => void) => {
    if (!res.ok) { setError(res.message ?? 'Something went wrong.'); setFields(res.fieldErrors ?? {}); return; }
    close();
    router.refresh();
  };
  const openGive = (level: StageKey, ids: string[] = []) => { setError(null); setFields({}); setGive({ level, ids, date: today(), note: '', search: '' }); };
  const doGive = () =>
    start(async () => {
      if (!give) return;
      finish(await giveAwardAction({ awardId: award.id, userIds: give.ids, awardedOn: give.date, note: give.note, level: give.level === 'target' ? undefined : give.level }), () => setGive(null));
    });
  const doRevoke = () =>
    start(async () => {
      if (!revoking) return;
      finish(await revokeAwardAction(revoking.id, reason), () => setRevoking(null));
    });

  const giveStage = give ? stages.find((s) => s.key === give.level) : undefined;
  const results = giveStage ? giveStage.members.filter((m) => !give?.search.trim() || m.fullName.toLowerCase().includes(give.search.trim().toLowerCase())).slice(0, 100) : [];
  const pct = eligibleCount ? Math.round((earnedCount / eligibleCount) * 100) : 0;
  const stageOf = (k: StageKey) => stages.find((s) => s.key === k);

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 mt-3 mb-5">
        <div className="flex items-start gap-3 min-w-0">
          <AwardImage name={award.name} size="lg" />
          <div className="min-w-0">
            <h1 className="text-xl md:text-2xl font-bold tracking-tight break-words">{award.name}</h1>
            <p className="text-sm text-muted">{CATEGORY_LABEL[award.category].title} · {KIND_LABEL[award.kind]}{award.sectionName ? ` · ${award.sectionName} only` : ''} {!award.isActive && <FlagBadge>Inactive</FlagBadge>}</p>
            {award.description && <p className="text-sm text-fg-2 mt-1 break-words">{award.description}</p>}
          </div>
        </div>
      </div>

      <dl className={`grid gap-3 text-center mb-5 ${isTarget || isSpecialised ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}`}>
        {isSpecialised ? (
          <>
            <div className="card p-3"><dd className="text-2xl font-bold text-emerald-400">{recipients.length}</dd><dt className="text-xs text-muted">Times given</dt></div>
            <div className="card p-3"><dd className="text-2xl font-bold text-amber-300">{earnedCount}</dd><dt className="text-xs text-muted">Members who received it</dt></div>
            <div className="card p-3"><dd className="text-2xl font-bold">{eligibleCount}</dd><dt className="text-xs text-muted">Eligible members</dt></div>
          </>
        ) : isTarget ? (
          <>
            <div className="card p-3"><dd className="text-2xl font-bold text-emerald-400">{earnedCount}</dd><dt className="text-xs text-muted">Earned</dt></div>
            <div className="card p-3"><dd className="text-2xl font-bold text-amber-300">{stageOf('target')?.count ?? 0}</dd><dt className="text-xs text-muted">Not yet</dt></div>
            <div className="card p-3"><dd className="text-2xl font-bold">{pct}%</dd><dt className="text-xs text-muted">of {eligibleCount} eligible</dt></div>
          </>
        ) : (
          <>
            <div className="card p-3"><dd className="text-2xl font-bold text-emerald-400">{earnedByLevel.basic}</dd><dt className="text-xs text-muted">Basic earned</dt></div>
            <div className="card p-3"><dd className="text-2xl font-bold text-emerald-400">{earnedByLevel.advanced}</dd><dt className="text-xs text-muted">Advanced earned</dt></div>
            <div className="card p-3"><dd className="text-2xl font-bold text-amber-300">{(stageOf('basic')?.count ?? 0) + (stageOf('advanced')?.count ?? 0)}</dd><dt className="text-xs text-muted">In progress</dt></div>
            <div className="card p-3"><dd className="text-2xl font-bold">{eligibleCount}</dd><dt className="text-xs text-muted">Eligible members</dt></div>
          </>
        )}
      </dl>

      <section aria-label="Requirements" className="card p-4 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-lg font-semibold">Requirements</h2>
            <p className="text-xs text-muted">{isSpecialised && award.officerVerified ? 'Founder checklist: the Captain, officers and Superadmin can edit these. Officers tick them off for each member; the award can be given once all are ticked.' : isSpecialised ? 'What a member needs to be given this award.' : award.officerVerified ? 'Seniors must achieve all of these. Officers tick them off for each member.' : <>Seniors tick these off when they propose a level on the <Link className="underline" href="/awards">Awards page</Link>; an officer then approves.</>}</p>
          </div>
          {canManage && <button className="btn-secondary" onClick={() => { setError(null); setEditReqs((v) => !v); }}>{editReqs ? 'Done' : 'Edit requirements'}</button>}
        </div>
        {editReqs && <div className="mb-3"><ErrorBanner message={error} /></div>}
        <div className={`grid gap-5 ${levels.length === 1 ? '' : levels.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
          {levels.map((lv) => {
            const list = reqsOf(lv, !editReqs);
            return (
              <div key={lv}>
                {levels.length > 1 && <p className="text-sm font-medium mb-2">{LEVEL_LABEL[lv]} level</p>}
                {editReqs ? (
                  <div className="flex flex-col gap-3">
                    <ul className="divide-y divide-line rounded-lg border border-line">
                      {list.map((x) => (
                        <li key={x.id} className={`flex items-center gap-2 px-3 py-2 ${x.isActive ? '' : 'opacity-50'}`}>
                          <span className="flex-1 text-sm break-words">{x.text}</span>
                          <button className="btn-secondary" disabled={busy} onClick={() => toggleReq(x)}>{x.isActive ? 'Remove' : 'Restore'}</button>
                        </li>
                      ))}
                      {list.length === 0 && <li className="px-3 py-2 text-sm text-muted">None yet.</li>}
                    </ul>
                    <div className="flex gap-2">
                      <input className="flex-1 rounded-lg border border-line bg-surface px-3 min-h-10" placeholder="New requirement" aria-label={`New ${lv} requirement`} maxLength={200} value={newReq[lv] ?? ''} onChange={(e) => setNewReq((t) => ({ ...t, [lv]: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && (newReq[lv] ?? '').trim() && !busy && addReq(lv)} />
                      <button className="btn-primary" disabled={busy || !(newReq[lv] ?? '').trim()} onClick={() => addReq(lv)}>Add</button>
                    </div>
                  </div>
                ) : isPresidentsAward(award.name) ? (
                  <ol className="text-sm text-fg-2 space-y-2">
                    {(checklist ?? PRESIDENT_REQUIREMENTS.map((t) => ({ label: t, ok: false, detail: '' }))).map((c) => (
                      <li key={c.label} className={`flex items-start gap-3 rounded-lg border px-3 py-2 ${c.ok ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-line bg-surface'}`}>
                        <span aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 rounded-full grid place-items-center text-xs ${c.ok ? 'bg-emerald-500 text-white' : 'border border-line text-transparent'}`}><FontAwesomeIcon icon={faCheck} /></span>
                        <span className={`flex-1 break-words ${c.ok ? 'text-fg' : ''}`}>{c.label}{checklist && c.detail && <span className="block text-xs text-muted">{c.detail}</span>}<span className="sr-only">{checklist ? (c.ok ? ' (met)' : ' (not met)') : ''}</span></span>
                      </li>
                    ))}
                  </ol>
                ) : list.length === 0 ? (
                  <p className="text-sm text-muted">No requirements set yet.</p>
                ) : (
                  <ol className="text-sm text-fg-2 space-y-2">
                    {list.map((x, i) => {
                      const done = !canManage && progress.some((p) => p.requirementId === x.id);
                      return (
                        <li key={x.id} className={`flex items-start gap-3 rounded-lg border px-3 py-2 ${done ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-line bg-surface'}`}>
                          {canManage ? (
                            <span className="w-5 shrink-0 text-muted">{i + 1}.</span>
                          ) : (
                            <span aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 rounded-full grid place-items-center text-xs ${done ? 'bg-emerald-500 text-white' : 'border border-line text-transparent'}`}>
                              <FontAwesomeIcon icon={faCheck} />
                            </span>
                          )}
                          <span className={`break-words ${done ? 'text-fg' : ''}`}>{x.text}{!canManage && <span className="sr-only">{done ? ' (achieved)' : ' (not yet achieved)'}</span>}</span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {propose && (
        <div className="flex flex-col items-end gap-3 mb-6">
          {!proposing && <ErrorBanner message={error} />}
          <div className="flex flex-wrap justify-end gap-3">
            {propose.map((p) => {
              const done = sent.includes(p.level);
              const why = done ? 'Proposal sent to your officer in charge and the Captain.' : p.why;
              return (
                <div key={p.level} className="flex flex-col items-end gap-1">
                  <button className="btn-primary" disabled={busy || done || !!p.why || !award.isActive} onClick={() => p.level === 'target' ? sendPropose({ level: 'target', ticked: [], note: '' }) : (setError(null), setFields({}), setProposing({ level: p.level, ticked: [], note: '' }))}>
                    {p.level === 'target' ? 'Propose' : `Propose ${LEVEL_LABEL[p.level]}`}
                  </button>
                  {why && <p className="text-xs text-muted">{why}</p>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <Dialog
        open={!!proposing}
        onClose={() => setProposing(null)}
        title={proposing ? `Propose ${LEVEL_LABEL[proposing.level]} level` : 'Propose'}
        pending={busy}
        footer={<>
          <button className="btn-secondary" disabled={busy} onClick={() => setProposing(null)}>Cancel</button>
          <button className="btn-primary" disabled={busy} onClick={() => proposing && sendPropose(proposing)}><SubmitLabel pending={busy} idle="Submit proposal" busy="Submitting..." /></button>
        </>}
      >
        {proposing && (
          <div className="flex flex-col gap-4">
            <ErrorBanner message={error} />
            <p className="text-sm text-fg-2">Tick each requirement you have completed.</p>
            {reqsOf(proposing.level).length === 0 && <p className="text-sm text-muted">This level has no requirements yet.</p>}
            <ul className="flex flex-col gap-1">
              {reqsOf(proposing.level).map((x) => (
                <li key={x.id}>
                  <label className="flex items-start gap-3 min-h-11 py-1 cursor-pointer">
                    <input type="checkbox" className="mt-1" checked={proposing.ticked.includes(x.id)} onChange={() => setProposing({ ...proposing, ticked: proposing.ticked.includes(x.id) ? proposing.ticked.filter((i) => i !== x.id) : [...proposing.ticked, x.id] })} />
                    <span className="break-words">{x.text}</span>
                  </label>
                </li>
              ))}
            </ul>
            {fields.requirementIds && <p className="text-sm text-red-300">{fields.requirementIds}</p>}
            <Field label="Note (optional)" name="note" value={proposing.note} onChange={(v) => setProposing({ ...proposing, note: v })} error={fields.note} maxLength={300} onPage />
            <CertificateInput error={fields.certificate} onChange={(certificate) => setProposing((s) => s && { ...s, certificate })} />
          </div>
        )}
      </Dialog>

      {canManage && (
        <>
          <div role="tablist" aria-label="Members" className="flex flex-wrap gap-2 mb-3">
            <button role="tab" aria-selected={tab === 'earned'} className={tab === 'earned' ? 'btn-primary' : 'btn-secondary'} onClick={() => setTab('earned')}>Earned ({recipients.length})</button>
            {(isPresidentsAward(award.name) ? [] : stages).map((s) => (
              <button key={s.key} role="tab" aria-selected={tab === s.key} className={tab === s.key ? 'btn-primary' : 'btn-secondary'} onClick={() => setTab(s.key)}>{s.label} ({s.count})</button>
            ))}
          </div>

          {tab === 'earned' ? (
            recipients.length === 0 ? <StateCard icon={faTrophy} title="No recipients yet" text="Nobody has earned this award yet." /> : (
              <ul className="card divide-y divide-line">
                {recipients.map((r) => (
                  <li key={r.id} className="p-3 md:p-4 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium break-words">{r.fullName}{r.level && <span className="ml-2"><FlagBadge>{LEVEL_LABEL[r.level as keyof typeof LEVEL_LABEL]}</FlagBadge></span>}</p>
                      <p className="text-xs text-muted">{[r.sectionName, r.rankName].filter(Boolean).join(' · ')}</p>
                    </div>
                    <div className="text-sm text-right">
                      <p>{r.awardedOn}</p>
                      <p className="text-xs text-muted">by {r.awardedByName}</p>
                    </div>
                    {r.note && <p className="text-sm text-fg-2 basis-full break-words">{r.note}</p>}
                    <button className="btn-secondary" aria-label={`Revoke from ${r.fullName}`} onClick={() => { setError(null); setFields({}); setReason(''); setRevoking(r); }}><FontAwesomeIcon icon={faBan} /> Revoke</button>
                  </li>
                ))}
              </ul>
            )
          ) : (() => {
            const st = stageOf(tab);
            if (!st || st.members.length === 0) return <StateCard icon={faAward} title="Nobody here" text="No members are at this stage." />;
            const total = isPresidentsAward(award.name) ? 0 : reqsOf(st.key).length;
            return (
              <div>
                {award.isActive && st.members.length > 0 && (
                  <div className="flex justify-end mb-3"><Link className="btn-primary max-md:w-full" href={`/awards/give/${award.id}?level=${st.key}`}><FontAwesomeIcon icon={faTrophy} /> {isSpecialised && !award.tiered ? 'Give award' : `Give ${LEVEL_LABEL[st.key]}`}</Link></div>
                )}
                <ul className="card divide-y divide-line">
                  {st.members.map((m) => (
                    <li key={m.id} className="p-3 md:p-4 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium break-words"><Link className="hover:underline" href={`/awards/${award.id}/member/${m.id}`}>{m.fullName}</Link></p>
                        <p className="text-xs text-muted">{[m.sectionName, m.rankName].filter(Boolean).join(' · ')}</p>
                      </div>
                      {total > 0 && <FlagBadge>{doneCount(m.id, st.key) >= total ? 'Ready' : `${doneCount(m.id, st.key)}/${total} done`}</FlagBadge>}
                      {total > 0 && canTick && <button className="btn-secondary" onClick={() => { setError(null); setChecking({ id: m.id, name: m.fullName, level: st.key }); }}>Requirements</button>}
                      {award.isActive && <Link className="btn-secondary" href={`/awards/give/${award.id}?level=${st.key}&user=${m.id}`}><FontAwesomeIcon icon={faTrophy} /> Give</Link>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
        </>
      )}

      <Dialog
        open={!!checking}
        onClose={() => setChecking(null)}
        title={checking ? `Requirements · ${checking.name}` : 'Requirements'}
        pending={busy}
        footer={<button className="btn-secondary" onClick={() => setChecking(null)}>Done</button>}
      >
        {checking && (
          <div className="flex flex-col gap-3">
            <ErrorBanner message={error} />
            <p className="text-sm text-fg-2">Tick each {isTarget ? '' : `${LEVEL_LABEL[checking.level]} `}requirement this member has achieved.</p>
            <ul className="flex flex-col gap-1">
              {reqsOf(checking.level).map((x) => (
                <li key={x.id}>
                  <label className="flex items-start gap-3 min-h-11 py-1 cursor-pointer">
                    <input type="checkbox" className="mt-1" disabled={busy} checked={isDone(checking.id, x.id)} onChange={(e) => tick(checking.id, x.id, e.target.checked)} />
                    <span className="break-words">{x.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!give}
        onClose={() => setGive(null)}
        title={give ? `Give ${award.name}${isTarget ? '' : ` · ${LEVEL_LABEL[give.level]}`}` : 'Give'}
        pending={busy}
        footer={<>
          <button className="btn-secondary" disabled={busy} onClick={() => setGive(null)}>Cancel</button>
          <button className="btn-primary" disabled={busy || !give?.ids.length} onClick={doGive}><SubmitLabel pending={busy} idle={`Give to ${give?.ids.length ?? 0} member(s)`} busy="Saving..." /></button>
        </>}
      >
        {give && (
          <div className="flex flex-col gap-4">
            <ErrorBanner message={error} />
            <Field label="Date" name="awardedOn" type="date" value={give.date} onChange={(v) => setGive({ ...give, date: v })} error={fields.awardedOn} required onPage />
            <Field label="Note (optional)" name="note" value={give.note} onChange={(v) => setGive({ ...give, note: v })} error={fields.note} maxLength={300} onPage />
            <div>
              <Field label="Search members" name="search" value={give.search} onChange={(v) => setGive({ ...give, search: v })} onPage />
              <ul className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-line divide-y divide-line" aria-label="Members">
                {results.map((m) => (
                  <li key={m.id}>
                    <label className="flex items-center gap-3 px-3 min-h-11 cursor-pointer hover:bg-subtle">
                      <input type="checkbox" checked={give.ids.includes(m.id)} onChange={() => setGive({ ...give, ids: give.ids.includes(m.id) ? give.ids.filter((i) => i !== m.id) : [...give.ids, m.id] })} />
                      <span className="flex-1 break-words">{m.fullName}</span>
                      <span className="text-xs text-muted">{m.sectionName}</span>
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
        body={revoking && <>Take <strong>{award.name}{revoking.level ? ` (${LEVEL_LABEL[revoking.level as keyof typeof LEVEL_LABEL]})` : ''}</strong> back from <strong>{revoking.fullName}</strong>? The record is kept in the audit log.</>}
        footer={<>
          <button className="btn-secondary" disabled={busy} onClick={() => setRevoking(null)}>Cancel</button>
          <button className="btn-danger" disabled={busy} onClick={doRevoke}><SubmitLabel pending={busy} idle="Revoke" busy="Revoking..." /></button>
        </>}
      >
        <div className="flex flex-col gap-4">
          <ErrorBanner message={error} />
          <Field label="Reason" name="reason" value={reason} onChange={setReason} error={fields.reason} required textarea maxLength={300} onPage />
        </div>
      </Dialog>
    </>
  );
}
