import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { faCalendarCheck } from '@fortawesome/free-solid-svg-icons';
import { requireUser } from '@/lib/server/auth/session';
import { ownAttendanceYear } from '@/lib/server/attendance/service';
import { StateCard } from '@/app/components/ui';

export const metadata: Metadata = { title: 'My attendance - BB6th Sibu' };

const MARK: Record<string, { label: string; cls: string }> = {
  present: { label: 'Present', cls: 'text-emerald-400' },
  late: { label: 'Late', cls: 'text-amber-300' },
  absent: { label: 'Absent', cls: 'text-red-400' },
};
const fmtDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// 每位成员只看得到自己的点名记录（只用登入者自己的 id，不接受别人的 id）
export default async function MyAttendancePage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const user = await requireUser();
  if (user.isSuperadmin) redirect('/dashboard'); // Superadmin 不是成员，没有点名记录
  const { year } = await searchParams;
  const a = await ownAttendanceYear(user.id, year);
  const total = a.totals.present + a.totals.late + a.totals.absent;

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold tracking-tight">My attendance</h1>
          <p className="text-sm text-muted">Your own attendance record{total ? ` · ${Math.round(((a.totals.present + a.totals.late) / total) * 100)}% attended in ${a.year}` : ''}.</p>
        </div>
        <nav aria-label="Year" className="flex gap-1 flex-wrap">
          {a.years.map((y) => (
            <Link key={y} href={`/my-attendance?year=${y}`} className={`px-3 min-h-10 inline-flex items-center rounded-full text-sm border ${y === a.year ? 'bg-violet-500/20 text-fg border-violet-400/50' : 'text-fg-2 border-line hover:bg-subtle'}`}>{y}</Link>
          ))}
        </nav>
      </div>

      <dl className="grid grid-cols-3 gap-3 text-center">
        {(['present', 'late', 'absent'] as const).map((k) => (
          <div key={k} className="card py-3">
            <dd className={`text-2xl font-bold tabular-nums ${MARK[k].cls}`}>{a.totals[k]}</dd>
            <dt className="text-xs text-muted">{MARK[k].label}</dt>
          </div>
        ))}
      </dl>

      {a.records.length === 0 ? (
        <StateCard icon={faCalendarCheck} title="No attendance recorded" text={`Nothing has been recorded for you in ${a.year}.`} />
      ) : (
        <ul className="card divide-y divide-line-soft p-0">
          {a.records.map((r) => (
            <li key={r.date} className="flex justify-between gap-3 px-4 py-3 text-sm">
              <span className="text-fg-2">{fmtDate(r.date)}</span>
              <span className={`font-medium ${MARK[r.status].cls}`}>{MARK[r.status].label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
