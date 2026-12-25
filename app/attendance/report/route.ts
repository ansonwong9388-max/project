import { getCurrentUser } from '@/lib/server/auth/session';
import { AppError } from '@/lib/server/errors';
import { getRequestMeta } from '@/lib/server/request';
import { attendanceReport, attendanceReportDetail } from '@/lib/server/attendance/report';
import { renderAttendanceReportPdf } from '@/lib/server/attendance/report-pdf';
import { renderAttendanceReportXlsx } from '@/lib/server/attendance/report-xlsx';

// 下载点名报告：/attendance/report?from=YYYY-MM-DD&to=YYYY-MM-DD[&format=xlsx]（只限 Captain 和 Superadmin）
// 默认是 PDF（每位成员的总数）；format=xlsx 是详细的 Excel（每个组别一张表，每位成员每天的出席）
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.mustChangePassword) return new Response('Please sign in.', { status: 401 });
  const params = new URL(request.url).searchParams;
  try {
    const data = await attendanceReport(user, params.get('from'), params.get('to'), await getRequestMeta());
    if (params.get('format') === 'xlsx') {
      const xlsx = await renderAttendanceReportXlsx(data, await attendanceReportDetail(data.from, data.to));
      return new Response(new Uint8Array(xlsx), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="attendance-detail-${data.from}-to-${data.to}.xlsx"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }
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
