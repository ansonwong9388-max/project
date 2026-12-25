import ExcelJS from 'exceljs';
import { SITE_CONFIG } from '@/lib/constants';
import type { AttendanceDetail, AttendanceReport } from './report';

/*
 * 点名报告（Excel）：PDF 只有每位成员的总数；这份是详细版。
 * - Summary：每个组别的总数
 * - 每个组别一张表：每位成员一行，每个点名日一列（P = Present，L = Late，A = Absent，空白 = 没有记录），最后是总数和出席率
 */

const STATUS = { present: 'P', late: 'L', absent: 'A' } as const;
const FILL = { present: 'FFD1FAE5', late: 'FFFEF3C7', absent: 'FFFEE2E2' } as const;
const HEADER_FILL = 'FFE8E8EE';

// Excel 的表名最多 31 个字，而且不能有 : \ / ? * [ ]，也不能重复
const sheetName = (name: string, used: Set<string>) => {
  const base = (name.replace(/[:\\/?*[\]]/g, ' ').trim() || 'Section').slice(0, 28);
  let n = base;
  for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base.slice(0, 28 - String(i).length - 1)} ${i}`;
  used.add(n.toLowerCase());
  return n;
};
// 防止名字以 = + - @ 开头被 Excel 当成公式
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const rateOf = (present: number, late: number, absent: number) => {
  const marked = present + late + absent;
  return marked ? (present + late) / marked : null;
};

export async function renderAttendanceReportXlsx(r: AttendanceReport, detail: AttendanceDetail): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = SITE_CONFIG.name;
  wb.created = r.generatedAt;
  const used = new Set<string>(['summary']);

  const sectionOrder: string[] = [];
  const bySection = new Map<string, AttendanceReport['members']>();
  for (const m of r.members) {
    const k = m.sectionName ?? 'No section';
    if (!bySection.has(k)) { bySection.set(k, []); sectionOrder.push(k); }
    bySection.get(k)!.push(m);
  }

  const styleHeader = (row: ExcelJS.Row) => {
    row.font = { bold: true };
    row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }; c.border = { bottom: { style: 'thin' } }; });
  };

  // ── Summary ──
  const sum = wb.addWorksheet('Summary');
  sum.addRow(['Attendance report']).font = { bold: true, size: 14 };
  sum.addRow([SITE_CONFIG.name]);
  sum.addRow([`Period: ${r.from} to ${r.to}`]);
  sum.addRow([`Generated: ${r.generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC by ${safe(r.generatedBy)}`]);
  sum.addRow([`Meeting days: ${r.meetingDays}. Rate = (present + late) / marked.`]);
  sum.addRow([]);
  styleHeader(sum.addRow(['Section', 'Members', 'Present', 'Late', 'Absent', 'Marked', 'Rate']));
  for (const k of sectionOrder) {
    const ms = bySection.get(k)!;
    const t = ms.reduce((a, m) => ({ p: a.p + m.present, l: a.l + m.late, a: a.a + m.absent }), { p: 0, l: 0, a: 0 });
    const row = sum.addRow([k, ms.length, t.p, t.l, t.a, t.p + t.l + t.a, rateOf(t.p, t.l, t.a)]);
    row.getCell(7).numFmt = '0%';
  }
  const all = r.totals;
  const totalRow = sum.addRow(['All sections', r.members.length, all.present, all.late, all.absent, all.marked, rateOf(all.present, all.late, all.absent)]);
  totalRow.font = { bold: true };
  totalRow.getCell(7).numFmt = '0%';
  sum.columns = [{ width: 26 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }];

  // ── 每个组别一张表 ──
  for (const k of sectionOrder) {
    const ms = bySection.get(k)!;
    const ws = wb.addWorksheet(sheetName(k, used), { views: [{ state: 'frozen', xSplit: 3, ySplit: 1 }] });
    const dateCols = detail.dates.length;
    const head = ws.addRow(['#', 'Name', 'Platoon', ...detail.dates, 'Present', 'Late', 'Absent', 'Marked', 'Rate']);
    styleHeader(head);
    head.height = 20;
    ms.forEach((m, i) => {
      const mine = detail.marks.get(m.id);
      const row = ws.addRow([i + 1, safe(m.fullName + (m.status === 'inactive' ? ' (inactive)' : '')), m.platoonName ?? '-', ...detail.dates.map((d) => { const s = mine?.get(d); return s ? STATUS[s] : ''; }), m.present, m.late, m.absent, m.marked, rateOf(m.present, m.late, m.absent)]);
      detail.dates.forEach((d, j) => {
        const s = mine?.get(d);
        const cell = row.getCell(4 + j);
        cell.alignment = { horizontal: 'center' };
        if (s) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[s] } };
      });
      row.getCell(4 + dateCols + 4).numFmt = '0%';
    });
    ws.getColumn(1).width = 5;
    ws.getColumn(2).width = 30;
    ws.getColumn(3).width = 14;
    for (let j = 0; j < dateCols; j++) ws.getColumn(4 + j).width = 11;
    for (let j = 0; j < 5; j++) ws.getColumn(4 + dateCols + j).width = 9;
    if (!ms.length) ws.addRow(['', 'No members']);
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
