'use client';

import { useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faFileExcel, faFilePdf } from '@fortawesome/free-solid-svg-icons';

// 点名报告 PDF（只给 Captain 和 Superadmin 显示；服务器也会再检查）
export default function ReportForm({ today }: { today: string }) {
  const [from, setFrom] = useState(today.slice(0, 8) + '01');
  const [to, setTo] = useState(today);
  const error = !from || !to ? 'Choose both dates.' : from > to ? 'The start date must be on or before the end date.' : null;
  const href = `/attendance/report?from=${from}&to=${to}`;

  return (
    <section className="card mb-4" aria-labelledby="report-heading">
      <h2 id="report-heading" className="card-heading">Attendance report</h2>
      <p className="text-sm text-muted mb-3">Download a PDF with each member&apos;s present, late and absent totals, or an Excel file with each section on its own sheet and every member&apos;s attendance for each meeting day.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col text-xs text-muted gap-1">
          From
          <input type="date" value={from} min="2000-01-01" max={today} onChange={(e) => setFrom(e.target.value)} className="form-input min-h-10" />
        </label>
        <label className="flex flex-col text-xs text-muted gap-1">
          To
          <input type="date" value={to} min="2000-01-01" max={today} onChange={(e) => setTo(e.target.value)} className="form-input min-h-10" />
        </label>
        {error ? (
          <>
            <button type="button" className="btn-primary" disabled><FontAwesomeIcon icon={faFilePdf} /> Download PDF</button>
            <button type="button" className="btn-secondary" disabled><FontAwesomeIcon icon={faFileExcel} /> Download Excel</button>
          </>
        ) : (
          <>
            <a href={href} className="btn-primary" download><FontAwesomeIcon icon={faFilePdf} /> Download PDF</a>
            <a href={`${href}&format=xlsx`} className="btn-secondary" download><FontAwesomeIcon icon={faFileExcel} /> Download Excel</a>
          </>
        )}
      </div>
      {error && <p className="text-xs text-red-300 mt-2">{error}</p>}
    </section>
  );
}
