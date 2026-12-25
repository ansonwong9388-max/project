import type { Metadata } from 'next';
import Link from 'next/link';
import { faLock, faUserSlash } from '@fortawesome/free-solid-svg-icons';
import { requireUser } from '@/lib/server/auth/session';
import { AppError } from '@/lib/server/errors';
import { getAttendance, isAttendanceDate, todayMy } from '@/lib/server/attendance/service';
import { StateCard } from '@/app/components/ui';
import { canGenerateAttendanceReport } from '@/lib/server/attendance/report';
import AttendanceTable from './attendance-table';
import ReportForm from './report-form';
import PlatoonAttendanceSection from './platoon-attendance';

export const metadata: Metadata = { title: 'Attendance - BB6th Sibu' };

type SP = { date?: string | string[]; platoon?: string | string[] };

// 从导航的 Attendance 进来（可带 ?platoon=）；权限检查在服务层
export default async function AttendancePage({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const today = todayMy();
  const date = isAttendanceDate(sp.date) ? sp.date : today;
  const platoon = typeof sp.platoon === 'string' ? sp.platoon : undefined;
  let data;
  try {
    data = await getAttendance(user, date, platoon);
  } catch (err) {
    if (err instanceof AppError && err.code === 'FORBIDDEN') {
      return <StateCard icon={faLock} title="You do not have access" text="Only platoon leaders, assistant leaders and officers can see attendance." action={<Link href="/dashboard" className="btn-secondary">Back to dashboard</Link>} />;
    }
    if (err instanceof AppError && err.code === 'NOT_FOUND') {
      return <StateCard icon={faUserSlash} title="Platoon not found" action={<Link href="/attendance" className="btn-secondary">Back to attendance</Link>} />;
    }
    throw err;
  }
  // 换日期或 Platoon 时重新开始，未储存的改动不会带过去
  return (
    <>
      {canGenerateAttendanceReport(user) && <div className="max-w-6xl mx-auto"><ReportForm today={today} /></div>}
      <AttendanceTable key={`${date}:${data.platoon?.id ?? ''}`} date={date} today={today} {...data} />
      {!data.platoon && <div className="max-w-6xl mx-auto"><PlatoonAttendanceSection user={user} /></div>}
    </>
  );
}
