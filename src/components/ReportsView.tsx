import { useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { HUMAN_VERIFICATION_NOTICE } from '../shared/scoring';
import type { InspectionRecord, RepairStatus } from '../shared/types';
import { SeverityText, StatusText, formatDateTime, formatShortDate } from './SeverityLabel';

export function ReportsView() {
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [severity, setSeverity] = useState('all');
  const [status, setStatus] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadFilteredRecords() {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ pageSize: '100' });
      if (severity !== 'all') qs.set('severity', severity);
      if (status !== 'all') qs.set('status', status);
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);

      const res = await apiRequest<{ inspections: InspectionRecord[] }>(`/api/inspections?${qs.toString()}`);
      setInspections(res.inspections);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load report records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadFilteredRecords();
  }, [severity, status, fromDate, toDate]);

  async function handleExportCsv() {
    setExportingCsv(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (severity !== 'all') qs.set('severity', severity);
      if (status !== 'all') qs.set('status', status);
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);

      await downloadAuthenticatedFile(
        `/api/reports/export.csv?${qs.toString()}`,
        `roadguard-report-${new Date().toISOString().slice(0, 10)}.csv`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setExportingCsv(false);
    }
  }

  function handleExportPdf() {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });
    const generatedAt = new Date().toISOString();

    doc.setFontSize(16);
    doc.setTextColor(15, 23, 42);
    doc.text('RoadGuard Predictive AI — Infrastructure Inspection Report', 40, 44);

    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Generated UTC: ${generatedAt}  |  Filters: Severity=${severity}, Status=${status}, Range=${fromDate || 'All'} to ${toDate || 'Present'}  |  Records: ${inspections.length}`,
      40,
      62
    );
    doc.text(`Notice: ${HUMAN_VERIFICATION_NOTICE}`, 40, 76);

    const rows = inspections.map((r) => [
      formatShortDate(r.inspectedAt),
      r.isSynthetic ? 'Synthetic' : 'Live',
      r.roadSegmentName || r.originalFilename,
      r.location.latitude !== null ? `${r.location.latitude.toFixed(4)}, ${r.location.longitude?.toFixed(4)}` : 'Missing',
      String(r.defectCount),
      `${(r.avgConfidence * 100).toFixed(1)}%`,
      `${r.severity} (${r.severityScore.toFixed(1)})`,
      `${r.riskScore.toFixed(1)}`,
      r.humanVerified ? 'Yes' : 'No',
      r.repairStatus,
    ]);

    autoTable(doc, {
      startY: 92,
      head: [
        [
          'Date (Measured)',
          'Source (Measured)',
          'Corridor / File (Measured)',
          'GPS (Measured)',
          'Defects (Est.)',
          'Confidence (Est.)',
          'Severity (Est.)',
          'Risk Score (Est.)',
          'Verified (Measured)',
          'Status (Measured)',
        ],
      ],
      body: rows,
      styles: { fontSize: 8, cellPadding: 5 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    });

    doc.save(`roadguard-report-${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  const countsBySeverity = [
    { name: 'Low', count: inspections.filter((i) => i.severity === 'Low').length, color: '#16A34A' },
    { name: 'Medium', count: inspections.filter((i) => i.severity === 'Medium').length, color: '#D97706' },
    { name: 'High', count: inspections.filter((i) => i.severity === 'High').length, color: '#DC2626' },
  ];

  const totalDefects = inspections.reduce((s, r) => s + r.defectCount, 0);
  const verifiedCount = inspections.filter((r) => r.humanVerified).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Engineering Reports & Data Export</h1>
          <p className="text-xs text-slate-500 mt-1">
            Filter authorized records and export timestamped CSV or PDF reports clearly distinguishing measured
            metadata from automated AI estimates.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={exportingCsv || inspections.length === 0}
            onClick={() => void handleExportCsv()}
            className="h-9 px-3.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exportingCsv ? 'Exporting CSV...' : 'Export CSV'}
          </button>
          <button
            type="button"
            disabled={inspections.length === 0}
            onClick={handleExportPdf}
            className="h-9 px-4 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-40 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Download PDF Report
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">From Date</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">To Date</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full h-9 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Severity Tier</label>
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="all">All Severities</option>
            <option value="High">High Risk</option>
            <option value="Medium">Medium Risk</option>
            <option value="Low">Low Risk</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Repair Status</label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="all">All Statuses</option>
            {(['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'] as RepairStatus[]).map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {/* Summary + Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="font-display text-sm font-bold text-slate-900">Report Snapshot</h2>
          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500">Matched Inspections (Measured)</dt>
              <dd className="font-mono tabular-nums font-bold text-slate-900">{inspections.length}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Human Verified (Measured)</dt>
              <dd className="font-mono tabular-nums font-bold text-emerald-700">{verifiedCount}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Total Localized Defects (Estimated)</dt>
              <dd className="font-mono tabular-nums font-bold text-slate-900">{totalDefects}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Generated Timestamp</dt>
              <dd className="font-mono tabular-nums text-slate-700">{formatDateTime(new Date().toISOString())}</dd>
            </div>
          </dl>
          <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100 leading-relaxed">
            CSV exports neutralize spreadsheet formula prefixes and mark every column explicitly as Measured, System,
            or Estimated.
          </p>
        </div>

        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-sm font-bold text-slate-900 mb-3">Filtered Severity Breakdown</h2>
          {inspections.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-slate-400">
              No records match the current report filters.
            </div>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={countsBySeverity} margin={{ top: 4, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip />
                  <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                    {countsBySeverity.map((c) => (
                      <Cell key={c.name} fill={c.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Measured vs Estimated Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-sm font-bold text-slate-900">
            Filtered Inspection Ledger — Measured vs. Estimated Fields
          </h2>
          <span className="text-xs text-slate-500 flex items-center gap-1">
            <Download className="w-3.5 h-3.5" />
            Ready for CSV / PDF export
          </span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading report records...</div>
        ) : inspections.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">No matching inspection records.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-4 font-semibold">Timestamp (Measured)</th>
                  <th className="py-2.5 px-3 font-semibold">Corridor / File (Measured)</th>
                  <th className="py-2.5 px-3 font-semibold">GPS (Measured)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Defects (Est.)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Confidence (Est.)</th>
                  <th className="py-2.5 px-3 font-semibold">Severity (Est.)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Risk Score (Est.)</th>
                  <th className="py-2.5 px-4 font-semibold">Status (Measured)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inspections.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatShortDate(item.inspectedAt)}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{item.roadSegmentName || item.originalFilename}</div>
                      <div className="text-[11px] text-slate-500">
                        {item.isSynthetic ? 'Synthetic Test Record' : 'Live Inspection'} ·{' '}
                        {item.humanVerified ? 'Verified' : 'Unverified'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {item.location.latitude !== null
                        ? `${item.location.latitude.toFixed(4)}, ${item.location.longitude?.toFixed(4)}`
                        : 'Missing'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right">{item.defectCount}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right">
                      {(item.avgConfidence * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3">
                      <SeverityText severity={item.severity} score={item.severityScore} />
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right font-semibold text-orange-700">
                      {item.riskScore.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusText status={item.repairStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
