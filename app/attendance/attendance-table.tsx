'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircleCheck, faChevronLeft, faLock, faRotateLeft, faUserCheck } from '@fortawesome/free-solid-svg-icons';
import { AnimatePresence, motion } from 'framer-motion';
import { saveAttendanceAction } from '@/app/actions/attendance';
import { ErrorBanner, StateCard, SubmitLabel } from '@/app/components/ui';
import type { AttendanceStatus, RosterRow } from '@/lib/server/attendance/service';

type Mark = AttendanceStatus;

const MARKS: { key: Mark; label: string; short: string; on: string }[] = [
  { key: 'present', label: 'Present', short: 'P', on: 'bg-emerald-500 text-black border-emerald-400' },
  { key: 'late', label: 'Late', short: 'L', on: 'bg-amber-400 text-black border-amber-300' },
  { key: 'absent', label: 'Absent', short: 'A', on: 'bg-red-500 text-white border-red-400' },
];

// 分组标签；General 放最后，包含所有人
const GROUPS = ['Junior', 'Senior', 'Officer', 'General'] as const;
type Group = (typeof GROUPS)[number];
const inGroup = (r: RosterRow, g: Group) => g === 'General' || r.sectionName === g;

type Props = { date: string; today: string; roster: RosterRow[]; saved: Record<string, Mark>; platoon: { id: number; name: string } | null; canMarkAny: boolean };

export default function AttendanceTable({ date, today, roster, saved, platoon, canMarkAny }: Props) {
  const router = useRouter();
  const [busy, start] = useTransition();
  // 只记还没储存的改动；null = 清掉
  const [edits, setEdits] = useState<Record<string, Mark | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [group, setGroup] = useState<Group>('General');
  // 储存成功的弹出提示，3 秒后自动消失
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const markOf = (id: string): Mark | null => (id in edits ? edits[id] : saved[id] ?? null);
  const changes = roster
    .map((r) => ({ userId: r.id, from: saved[r.id] ?? null, to: markOf(r.id) }))
    .filter((c) => c.from !== c.to);
  const dirty = changes.length > 0;

  // 还有未储存的改动时，关闭或重新整理前先提醒
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const edit = (next: Record<string, Mark | null>) => {
    setJustSaved(false);
    setEdits((cur) => ({ ...cur, ...next }));
  };
  const setMark = (id: string, m: Mark) => edit({ [id]: markOf(id) === m ? null : m });
  const shown = roster.filter((r) => inGroup(r, group));
  // 只改目前标签里自己能点的人
  const setAll = (m: Mark | null) => edit(Object.fromEntries(shown.filter((r) => r.editable).map((r) => [r.id, m])));
  const hrefFor = (d: string) => `/attendance?date=${d}${platoon ? `&platoon=${platoon.id}` : ''}`;
  const changeDate = (d: string) => {
    if (d === date || d < '2000-01-01' || d > today) return;
    if (dirty && !window.confirm('You have unsaved attendance. Discard it and change the date?')) return;
    start(() => router.push(hrefFor(d)));
  };
  const save = () =>
    start(async () => {
      setError(null);
      setJustSaved(false);
      const n = changes.length;
      const res = await saveAttendanceAction(date, changes);
      start(() => {
        if (!res.ok) {
          setError(res.message);
          // 别人改了：载入最新的点名，自己的改动保留
          if (res.code === 'CONFLICT') router.refresh();
          return;
        }
        setEdits({});
        setJustSaved(true);
        setToast(`Attendance saved (${n} change${n === 1 ? '' : 's'})`);
      });
    });

  const counts = { present: 0, late: 0, absent: 0 };
  for (const r of shown) {
    const m = markOf(r.id);
    if (m) counts[m]++;
  }
  const unmarked = shown.length - counts.present - counts.late - counts.absent;

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          {platoon && <Link href="/attendance" className="back-link"><FontAwesomeIcon icon={faChevronLeft} /> Attendance</Link>}
          <h1 className="text-xl md:text-2xl font-bold tracking-tight">Attendance{platoon ? ` - ${platoon.name}` : ''}</h1>
          <p className="text-sm text-muted">{canMarkAny ? 'Mark attendance for the selected date. Members you cannot change are locked.' : 'You can view attendance. Only platoon leaders and officers can change it.'}</p>
        </div>
        <label className="flex flex-col text-xs text-muted gap-1 max-md:w-full">
          Date
          <input type="date" value={date} min="2000-01-01" max={today} disabled={busy} onChange={(e) => changeDate(e.target.value)} className="form-input min-h-10" />
        </label>
      </div>

      <ErrorBanner message={error} />

      <AnimatePresence>
        {toast && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.2 }}
            className="fixed top-4 left-1/2 -translate-x-1/2 z-[10001] flex items-center gap-2 rounded-xl border border-emerald-400/40 bg-surface px-4 py-3 text-sm font-medium shadow-2xl"
          >
            <FontAwesomeIcon icon={faCircleCheck} className="text-emerald-400" /> {toast}
          </motion.div>
        )}
      </AnimatePresence>

      {roster.length === 0 ? (
        <StateCard icon={faUserCheck} title="No members to mark" text={platoon ? 'This platoon has no active members you can see.' : 'There are no active members you can see.'} />
      ) : (
        <section className="rounded-2xl bg-black text-white border border-neutral-800 overflow-hidden" aria-label={`Attendance for ${date}`}>
          <div className="flex flex-wrap gap-2 px-4 py-3 border-b border-neutral-800" role="group" aria-label="Filter by section">
            {GROUPS.map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={group === g}
                onClick={() => setGroup(g)}
                className={`px-3 min-h-9 rounded-lg border text-sm font-medium tabular-nums ${group === g ? 'bg-white text-black border-white' : 'border-neutral-700 text-neutral-400 hover:bg-neutral-900 hover:text-white'}`}
              >
                {g} ({roster.filter((r) => inGroup(r, g)).length})
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-neutral-800">
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
              <div><dt className="inline text-neutral-400">Present </dt><dd className="inline font-semibold text-emerald-400">{counts.present}</dd></div>
              <div><dt className="inline text-neutral-400">Late </dt><dd className="inline font-semibold text-amber-300">{counts.late}</dd></div>
              <div><dt className="inline text-neutral-400">Absent </dt><dd className="inline font-semibold text-red-400">{counts.absent}</dd></div>
              <div><dt className="inline text-neutral-400">Unmarked </dt><dd className="inline font-semibold">{unmarked}</dd></div>
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <span role="status" className="text-sm text-neutral-400">{dirty ? `${changes.length} unsaved` : justSaved ? 'Saved' : ''}</span>
              {canMarkAny && (
                <>
                  <button className="px-3 min-h-9 rounded-lg text-sm border border-neutral-700 hover:bg-neutral-900" disabled={busy} onClick={() => setAll('present')}>All present</button>
                  <button className="px-3 min-h-9 rounded-lg text-sm border border-neutral-700 hover:bg-neutral-900 inline-flex items-center gap-1.5" disabled={busy} onClick={() => setAll(null)}><FontAwesomeIcon icon={faRotateLeft} /> Clear</button>
                  <button className="btn-primary" disabled={busy || !dirty} onClick={save}><SubmitLabel pending={busy} idle="Save" busy="Saving..." /></button>
                </>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase tracking-wider text-neutral-400 bg-neutral-950">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold w-10">#</th>
                  <th className="px-4 py-3 text-left font-semibold">Name</th>
                  <th className="px-4 py-3 text-left font-semibold max-sm:hidden">Rank</th>
                  <th className="px-4 py-3 text-left font-semibold max-md:hidden">Platoon</th>
                  <th className="px-4 py-3 text-right font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr className="border-t border-neutral-800"><td colSpan={5} className="px-4 py-6 text-center text-neutral-500">No {group} members to show.</td></tr>
                )}
                {shown.map((r, i) => {
                  const m = markOf(r.id);
                  return (
                    <tr key={r.id} className="border-t border-neutral-800 hover:bg-neutral-900/60">
                      <td className="px-4 py-2.5 text-neutral-500 tabular-nums">{i + 1}</td>
                      <td className="px-4 py-2.5">
                        <span className="font-medium">{r.fullName}</span>
                        <span className="block text-xs text-neutral-500">
                          {r.sectionName}
                          <span className="sm:hidden"> · {r.rankName}</span>
                          {r.platoonRole && <> · {r.platoonRole === 'leader' ? 'Leader' : 'Assistant'}</>}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-neutral-300 max-sm:hidden">{r.rankName}</td>
                      <td className="px-4 py-2.5 text-neutral-300 max-md:hidden">{r.platoonName ?? <span className="text-neutral-600">-</span>}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex justify-end items-center gap-1.5" role="group" aria-label={`Attendance for ${r.fullName}`}>
                          {!r.editable && <FontAwesomeIcon icon={faLock} className="text-neutral-600 text-xs mr-1" title="Only this member's platoon leader or an officer can change this" />}
                          {MARKS.map((x) => (
                            <button
                              key={x.key}
                              aria-pressed={m === x.key}
                              aria-label={x.label}
                              title={x.label}
                              disabled={busy || !r.editable}
                              onClick={() => setMark(r.id, x.key)}
                              className={`h-9 min-w-9 px-2 rounded-lg border text-xs font-bold disabled:cursor-not-allowed ${m === x.key ? x.on : r.editable ? 'border-neutral-700 text-neutral-400 hover:bg-neutral-800 hover:text-white' : 'border-neutral-800 text-neutral-600'}`}
                            >
                              <span className="md:hidden">{x.short}</span>
                              <span className="max-md:hidden">{x.label}</span>
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
