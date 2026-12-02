import PDFDocument from 'pdfkit';
import { SITE_CONFIG } from '@/lib/constants';
import type { AttendanceReport } from './report';

// A4 直式，每位成员一行；页面不够时自动换页并重画表头
const M = 40;
const ROW = 18;
const COLS = [
  { key: 'no', label: '#', w: 24, align: 'right' },
  { key: 'name', label: 'Name', w: 150, align: 'left' },
  { key: 'section', label: 'Section', w: 70, align: 'left' },
  { key: 'platoon', label: 'Platoon', w: 60, align: 'left' },
  { key: 'present', label: 'Present', w: 45, align: 'right' },
  { key: 'late', label: 'Late', w: 35, align: 'right' },
  { key: 'absent', label: 'Absent', w: 42, align: 'right' },
  { key: 'marked', label: 'Marked', w: 44, align: 'right' },
  { key: 'rate', label: 'Rate', w: 45, align: 'right' },
] as const;

const fmtDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmtStamp = (d: Date) => d.toLocaleString('en-MY', { timeZone: 'Asia/Kuching', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function renderAttendanceReportPdf(r: AttendanceReport): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: M, bufferPages: true, info: { Title: `Attendance report ${r.from} to ${r.to}`, Author: SITE_CONFIG.name } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - M * 2;
  const bottom = () => doc.page.height - M - 20;

  // ── 标题和总览 ──
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#111').text('Attendance report', M, M);
  doc.font('Helvetica').fontSize(10).fillColor('#444').text(SITE_CONFIG.name);
  doc.moveDown(0.6);
  doc.fillColor('#111').text(`Period: ${fmtDate(r.from)} - ${fmtDate(r.to)}`);
  doc.text(`Generated: ${fmtStamp(r.generatedAt)} by ${r.generatedBy}`);
  doc.moveDown(0.6);
  const t = r.totals;
  doc.font('Helvetica-Bold').text(
    `Meeting days: ${r.meetingDays}    Members: ${r.members.length}    Present: ${t.present}    Late: ${t.late}    Absent: ${t.absent}    Overall rate: ${t.rate === null ? '-' : t.rate + '%'}`,
    { width },
  );
  doc.font('Helvetica').fontSize(8).fillColor('#666').text('Rate = (present + late) / marked. Members are listed by their current section and platoon. Inactive members appear only if they were marked in this period.', { width });
  doc.moveDown(0.8);

  // ── 表格 ──
  const drawRow = (cells: Record<string, string>, y: number, opts: { header?: boolean; shade?: boolean } = {}) => {
    if (opts.header) doc.rect(M, y - 4, width, ROW).fill('#e8e8ee');
    else if (opts.shade) doc.rect(M, y - 4, width, ROW).fill('#f6f6f8');
    doc.font(opts.header ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#111');
    let x = M + 4;
    for (const c of COLS) {
      doc.text(cells[c.key] ?? '', x, y, { width: c.w - 6, align: c.align, lineBreak: false, ellipsis: true });
      x += c.w;
    }
  };
  const header = Object.fromEntries(COLS.map((c) => [c.key, c.label]));
  let y = doc.y;
  drawRow(header, y, { header: true });
  y += ROW;

  if (!r.members.length) {
    doc.font('Helvetica').fontSize(10).fillColor('#666').text('No members to report.', M, y + 4);
  }
  r.members.forEach((m, i) => {
    if (y + ROW > bottom()) {
      doc.addPage();
      y = M;
      drawRow(header, y, { header: true });
      y += ROW;
    }
    drawRow({
      no: String(i + 1),
      name: m.fullName + (m.status === 'inactive' ? ' (inactive)' : ''),
      section: m.sectionName ?? '-',
      platoon: m.platoonName ?? '-',
      present: String(m.present),
      late: String(m.late),
      absent: String(m.absent),
      marked: String(m.marked),
      rate: m.rate === null ? '-' : `${m.rate}%`,
    }, y, { shade: i % 2 === 1 });
    y += ROW;
  });

  // ── 页码 ──
  const range = doc.bufferedPageRange();
  for (let p = range.start; p < range.start + range.count; p++) {
    doc.switchToPage(p);
    doc.font('Helvetica').fontSize(8).fillColor('#888')
      .text(`Page ${p + 1} of ${range.count}  ·  Confidential: member attendance`, M, doc.page.height - M - 8, { width, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}
