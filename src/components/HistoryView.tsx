import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, Search, Trash2, X } from 'lucide-react';
import { apiRequest, fetchAuthenticatedBlobUrl } from '../lib/api';
import type { InspectionRecord, RepairStatus, UserProfile } from '../shared/types';
import { BoundingBoxViewer } from './BoundingBoxViewer';
import { SeverityText, StatusText, formatDateTime } from './SeverityLabel';

interface HistoryViewProps {
  user: UserProfile;
  onNavigate: (tab: string) => void;
}

export function HistoryView({ user, onNavigate }: HistoryViewProps) {
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected detail modal state
  const [selected, setSelected] = useState<InspectionRecord | null>(null);
  const [mediaBlobUrl, setMediaBlobUrl] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [latDraft, setLatDraft] = useState('');
  const [lngDraft, setLngDraft] = useState('');
  const [savingDetail, setSavingDetail] = useState(false);

  async function loadHistory(targetPage = page) {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ page: String(targetPage), pageSize: '15' });
      if (severityFilter !== 'all') qs.set('severity', severityFilter);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());

      const res = await apiRequest<{
        inspections: InspectionRecord[];
        pagination: { page: number; totalPages: number; total: number };
      }>(`/api/inspections?${qs.toString()}`);

      setInspections(res.inspections);
      setPage(res.pagination.page);
      setTotalPages(res.pagination.totalPages);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load inspection history.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadHistory(1);
  }, [severityFilter, statusFilter]);

  useEffect(() => {
    if (!selected) {
      if (mediaBlobUrl) {
        URL.revokeObjectURL(mediaBlobUrl);
        setMediaBlobUrl(null);
      }
      return;
    }

    setNotesDraft(selected.reviewerNotes || '');
    setLatDraft(selected.location.latitude !== null ? String(selected.location.latitude) : '');
    setLngDraft(selected.location.longitude !== null ? String(selected.location.longitude) : '');

    let active = true;
    if (selected.mediaUrl) {
      fetchAuthenticatedBlobUrl(selected.mediaUrl)
        .then((url) => {
          if (active) setMediaBlobUrl(url);
          else URL.revokeObjectURL(url);
        })
        .catch(() => {
          if (active) setMediaBlobUrl(null);
        });
    } else {
      setMediaBlobUrl(null);
    }

    return () => {
      active = false;
    };
  }, [selected?.id]);

  async function handleSaveReview(updates: {
    humanVerified?: boolean;
    reviewerNotes?: string;
    repairStatus?: RepairStatus;
    latitude?: number | null;
    longitude?: number | null;
  }) {
    if (!selected) return;
    setSavingDetail(true);
    setError(null);
    try {
      const res = await apiRequest<{ inspection: InspectionRecord }>(`/api/inspections/${selected.id}`, {
        method: 'PATCH',
        body: updates,
      });
      setSelected(res.inspection);
      await loadHistory(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save inspection review.');
    } finally {
      setSavingDetail(false);
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await apiRequest(`/api/inspections/${id}`, { method: 'DELETE' });
      if (selected?.id === id) setSelected(null);
      await loadHistory(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete inspection.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Inspection History & Audit Archive</h1>
          <p className="text-xs text-slate-500 mt-1">
            Review stored media metadata, model versions, bounding boxes, reviewer verification status, and repair
            lifecycle.
          </p>
        </div>
        <div className="font-mono tabular-nums text-xs text-slate-500">{total} total record(s)</div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadHistory(1);
            }}
            placeholder="Search filename, corridor, street label, or notes..."
            className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-md"
          />
        </div>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-md"
        >
          <option value="all">All Severities</option>
          <option value="High">High Risk</option>
          <option value="Medium">Medium Risk</option>
          <option value="Low">Low Risk</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-md"
        >
          <option value="all">All Statuses</option>
          {(['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'] as RepairStatus[]).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void loadHistory(1)}
          className="h-9 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
        >
          Apply
        </button>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading inspection archive...</div>
        ) : inspections.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-800">No inspection records found</p>
            <p className="text-xs text-slate-500">Adjust filters or run a new road inspection to populate history.</p>
            {user.role !== 'Viewer' && (
              <button
                type="button"
                onClick={() => onNavigate('inspect')}
                className="mt-2 h-9 px-4 text-xs font-semibold text-white bg-orange-600 rounded-lg cursor-pointer"
              >
                New Inspection
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-4 font-semibold">Inspection / Corridor</th>
                  <th className="py-3 px-3 font-semibold">Model & Mode</th>
                  <th className="py-3 px-3 font-semibold text-right">Defects</th>
                  <th className="py-3 px-3 font-semibold text-right">Confidence</th>
                  <th className="py-3 px-3 font-semibold">Severity</th>
                  <th className="py-3 px-3 font-semibold">Verification</th>
                  <th className="py-3 px-3 font-semibold">Status</th>
                  <th className="py-3 px-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inspections.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">
                        {item.roadSegmentName || item.originalFilename}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                        {formatDateTime(item.inspectedAt)} · {item.mediaType.toUpperCase()}
                        {item.isSynthetic ? ' · Synthetic' : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-600">
                      <div className="font-mono text-[11px]">{item.detectionMode}</div>
                      <div className="text-[11px] text-slate-400 truncate max-w-[160px]">{item.modelVersion}</div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-900">{item.defectCount}</td>
                    <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-700">
                      {(item.avgConfidence * 100).toFixed(1)}%
                    </td>
                    <td className="py-3 px-3">
                      <SeverityText severity={item.severity} score={item.severityScore} />
                    </td>
                    <td className="py-3 px-3 text-slate-600">
                      {item.humanVerified ? (
                        <span className="text-emerald-700 font-semibold">Verified</span>
                      ) : (
                        <span className="text-amber-700">Pending Review</span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <StatusText status={item.repairStatus} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelected(item)}
                        className="inline-flex items-center gap-1 text-orange-700 hover:underline font-semibold mr-3 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Inspect
                      </button>
                      {user.role === 'Admin' && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(item.id)}
                          aria-label={`Delete inspection ${item.originalFilename}`}
                          className="text-slate-400 hover:text-red-600 cursor-pointer align-middle"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => void loadHistory(page - 1)}
                className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => void loadHistory(page + 1)}
                className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Inspection Detail Modal */}
      {selected && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Inspection detail viewer"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <div className="text-xs font-mono text-slate-500">
                  ID {selected.id} · {formatDateTime(selected.inspectedAt)}
                </div>
                <h2 className="font-display text-lg font-bold text-slate-900 mt-0.5">
                  {selected.roadSegmentName || selected.originalFilename}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close detail dialog"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 space-y-4">
                <BoundingBoxViewer
                  imageUrl={mediaBlobUrl}
                  alt={selected.originalFilename}
                  defects={selected.defects}
                />

                {selected.defects.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1.5 pr-3 font-semibold">Class</th>
                          <th className="py-1.5 pr-3 font-semibold text-right">Confidence</th>
                          <th className="py-1.5 pr-3 font-semibold">Severity</th>
                          <th className="py-1.5 font-semibold">Evidence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selected.defects.map((d, i) => (
                          <tr key={d.id ?? i}>
                            <td className="py-2 pr-3 font-semibold text-slate-900">{d.label}</td>
                            <td className="py-2 pr-3 font-mono tabular-nums text-right">
                              {(d.confidence * 100).toFixed(1)}%
                            </td>
                            <td className="py-2 pr-3">
                              <SeverityText severity={d.severityContribution} />
                            </td>
                            <td className="py-2 text-slate-600">{d.evidenceNote}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 space-y-4 text-xs">
                <dl className="grid grid-cols-2 gap-y-2 border-b border-slate-100 pb-3">
                  <dt className="text-slate-500">Severity</dt>
                  <dd className="text-right">
                    <SeverityText severity={selected.severity} score={selected.severityScore} />
                  </dd>
                  <dt className="text-slate-500">Composite Risk</dt>
                  <dd className="text-right font-mono tabular-nums font-bold text-orange-700">
                    {selected.riskScore.toFixed(1)} / 100
                  </dd>
                  <dt className="text-slate-500">Model Version</dt>
                  <dd className="text-right font-mono text-slate-800">{selected.modelVersion}</dd>
                  <dt className="text-slate-500">Inspector</dt>
                  <dd className="text-right text-slate-800">{selected.inspectorName || 'Unknown'}</dd>
                  <dt className="text-slate-500">GPS Provenance</dt>
                  <dd className="text-right text-slate-800">{selected.location.coordinateSource}</dd>
                </dl>

                {selected.weatherContext && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                    <div className="font-semibold text-slate-800">
                      Weather Context ({selected.weatherContext.source})
                    </div>
                    <div className="font-mono text-slate-700">
                      {selected.weatherContext.temperatureC ?? 'N/A'}°C ·{' '}
                      {selected.weatherContext.precipitationMm ?? 'N/A'}mm · {selected.weatherContext.conditionSummary}
                    </div>
                    <div className="text-[11px] text-slate-500">{selected.weatherContext.disclaimer}</div>
                  </div>
                )}

                {user.role !== 'Viewer' && (
                  <div className="space-y-3 pt-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">Human Engineering Verification</span>
                      <button
                        type="button"
                        disabled={savingDetail}
                        onClick={() => void handleSaveReview({ humanVerified: !selected.humanVerified })}
                        className={`h-8 px-3 text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer ${
                          selected.humanVerified
                            ? 'bg-emerald-700 text-white'
                            : 'bg-slate-900 text-white hover:bg-slate-800'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {selected.humanVerified ? 'Verified' : 'Mark Verified'}
                      </button>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Repair Status</label>
                      <select
                        disabled={savingDetail}
                        value={selected.repairStatus}
                        onChange={(e) => void handleSaveReview({ repairStatus: e.target.value as RepairStatus })}
                        className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        {(['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'] as RepairStatus[]).map(
                          (st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          )
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Manual GPS Coordinates</label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          step="any"
                          value={latDraft}
                          onChange={(e) => setLatDraft(e.target.value)}
                          placeholder="Latitude"
                          className="h-8 px-2 font-mono border border-slate-300 rounded-md"
                        />
                        <input
                          type="number"
                          step="any"
                          value={lngDraft}
                          onChange={(e) => setLngDraft(e.target.value)}
                          placeholder="Longitude"
                          className="h-8 px-2 font-mono border border-slate-300 rounded-md"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Reviewer Notes</label>
                      <textarea
                        rows={3}
                        value={notesDraft}
                        onChange={(e) => setNotesDraft(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-md"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={savingDetail}
                      onClick={() =>
                        void handleSaveReview({
                          reviewerNotes: notesDraft,
                          ...(latDraft && lngDraft
                            ? { latitude: Number(latDraft), longitude: Number(lngDraft) }
                            : {}),
                        })
                      }
                      className="w-full h-9 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-md cursor-pointer"
                    >
                      {savingDetail ? 'Saving Changes...' : 'Save Notes & Location'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
