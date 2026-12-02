import { getCurrentUser } from '@/lib/server/auth/session';
import { AppError } from '@/lib/server/errors';
import { getRequestMeta } from '@/lib/server/request';
import { attendanceReport } from '@/lib/server/attendance/report';
import { renderAttendanceReportPdf } from '@/lib/server/attendance/report-pdf';

// 下载点名报告 PDF：/attendance/report?from=YYYY-MM-DD&to=YYYY-MM-DD（只限 Captain 和 Superadmin）
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.mustChangePassword) return new Response('Please sign in.', { status: 401 });
  const params = new URL(request.url).searchParams;
  try {
    const data = await attendanceReport(user, params.get('from'), params.get('to'), await getRequestMeta());
    const pdf = await renderAttendanceReportPdf(data);
    return new Response(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="attendance-report-${data.from}-to-${data.to}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    if (err instanceof AppError) {
      return new Response(err.message, { status: err.code === 'FORBIDDEN' ? 403 : 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    throw err;
  }
}
