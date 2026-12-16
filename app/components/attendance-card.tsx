import Link from 'next/link';
import type { MemberAttendance } from '@/lib/server/attendance/service';

const MARK: Record<string, { label: string; cls: string }> = {
  present: { label: 'Present', cls: 'text-emerald-400' },
  late: { label: 'Late', cls: 'text-amber-300' },
  absent: { label: 'Absent', cls: 'text-red-400' },
};
const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' });

/** 一位成员的点名记录：本人、他的 Leader / Assistant Leader、军官以上才看得到（由呼叫的页面检查） */
export default function AttendanceCard({ a, title = 'Attendance' }: { a: MemberAttendance; title?: string }) {
  const total = a.totals.present + a.totals.late + a.totals.absent;
  return (
    <section className="card">
      <h2 className="card-heading">{title}</h2>
      {total === 0 && a.recent.length === 0 ? (
        <p className="text-sm text-muted">No attendance recorded.</p>
      ) : (
        <>
          <p className="text-xs text-muted mb-2">{a.year}{total ? ` · ${Math.round(((a.totals.present + a.totals.late) / total) * 100)}% attended` : ''}</p>
          <dl className="grid grid-cols-3 gap-2 text-center mb-4">
            {(['present', 'late', 'absent'] as const).map((k) => (
              <div key={k} className="rounded-lg bg-subtle py-2">
                <dd className={`text-lg font-bold tabular-nums ${MARK[k].cls}`}>{a.totals[k]}</dd>
                <dt className="text-xs text-muted">{MARK[k].label}</dt>
              </div>
            ))}
          </dl>
          {a.recent.length > 0 && (
            <ul className="space-y-1.5 text-sm">
              {a.recent.map((r) => (
                <li key={r.date} className="flex justify-between gap-3">
                  <span className="text-fg-2">{fmtDate(r.date)}</span>
                  <span className={MARK[r.status].cls}>{MARK[r.status].label}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {title === 'My attendance' && <Link href="/my-attendance" className="mt-3 inline-block text-sm font-medium text-violet-300 hover:text-violet-200">View full record</Link>}
    </section>
  );
}
