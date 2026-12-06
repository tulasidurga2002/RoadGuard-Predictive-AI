import { useEffect, useState, type FormEvent } from 'react';
import { Plus, RefreshCw, Wrench } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { RepairStatus, RoadSegment, SeverityLevel, UserProfile, WorkOrder } from '../shared/types';
import { SeverityText, StatusText, formatDateTime, formatShortDate } from './SeverityLabel';

interface WorkOrdersViewProps {
  user: UserProfile;
}

const STATUS_OPTIONS: RepairStatus[] = ['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'];

export function WorkOrdersView({ user }: WorkOrdersViewProps) {
  const [orders, setOrders] = useState<WorkOrder[]>([]);
  const [segments, setSegments] = useState<RoadSegment[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create work order modal/panel
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [segmentId, setSegmentId] = useState('');
  const [severity, setSeverity] = useState<SeverityLevel>('High');
  const [assignedTo, setAssignedTo] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [estimatedCost, setEstimatedCost] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Per-row quick update note
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (severityFilter !== 'all') qs.set('severity', severityFilter);
      const [woRes, segRes] = await Promise.all([
        apiRequest<{ workOrders: WorkOrder[] }>(`/api/work-orders?${qs.toString()}`),
        apiRequest<{ segments: RoadSegment[] }>('/api/segments'),
      ]);
      setOrders(woRes.workOrders);
      setSegments(segRes.segments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load maintenance work orders.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [statusFilter, severityFilter]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest('/api/work-orders', {
        method: 'POST',
        body: {
          title,
          description,
          roadSegmentId: segmentId || null,
          severity,
          assignedTo,
          dueDate: dueDate ? new Date(dueDate).toISOString() : null,
          estimatedCostUsd: estimatedCost ? Number(estimatedCost) : null,
        },
      });
      setShowCreate(false);
      setTitle('');
      setDescription('');
      setSegmentId('');
      setAssignedTo('');
      setDueDate('');
      setEstimatedCost('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create work order.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusChange(order: WorkOrder, nextStatus: RepairStatus) {
    setUpdatingId(order.id);
    setError(null);
    try {
      await apiRequest(`/api/work-orders/${order.id}`, {
        method: 'PATCH',
        body: {
          status: nextStatus,
          notes: `Status transitioned from ${order.status} to ${nextStatus} by ${user.fullName}.`,
        },
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update work order status.');
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleAssigneeSave(order: WorkOrder, nextAssignee: string) {
    setUpdatingId(order.id);
    setError(null);
    try {
      await apiRequest(`/api/work-orders/${order.id}`, {
        method: 'PATCH',
        body: {
          assignedTo: nextAssignee,
          notes: `Assigned maintenance unit updated to "${nextAssignee || 'Unassigned'}".`,
        },
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update assignee.');
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Smart Maintenance Prioritization</h1>
          <p className="text-xs text-slate-500 mt-1">
            Work orders ranked by transparent composite priority score combining severity, detection confidence,
            traffic AADT, recurrence, and drainage/weather context.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter work orders by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Statuses</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter work orders by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Severities</option>
            <option value="High">High Risk</option>
            <option value="Medium">Medium Risk</option>
            <option value="Low">Low Risk</option>
          </select>

          <button
            type="button"
            onClick={() => void loadData()}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>

          {user.role !== 'Viewer' && (
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="h-9 px-4 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Work Order
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {showCreate && user.role !== 'Viewer' && (
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="font-display text-sm font-bold text-slate-900">Create Maintenance Work Order</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Work Order Title</label>
              <input
                required
                minLength={3}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Full-depth asphalt patch — Oak St EB"
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Road Segment</label>
              <select
                value={segmentId}
                onChange={(e) => setSegmentId(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">General corridor (no segment linked)</option>
                {segments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.segmentCode} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Severity Tier</label>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="High">High Risk</option>
                <option value="Medium">Medium Risk</option>
                <option value="Low">Low Risk</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Crew / Contractor</label>
              <input
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                placeholder="District 1 Paving Crew"
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Due Date</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full h-9 px-3 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Estimated Cost (USD)</label>
              <input
                type="number"
                min={0}
                step="50"
                value={estimatedCost}
                onChange={(e) => setEstimatedCost(e.target.value)}
                placeholder="6500"
                className="w-full h-9 px-3 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Scope & Safety Notes</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Traffic control notes, mill depth, material requirements..."
              className="w-full p-2.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="h-9 px-3 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              {submitting ? 'Creating...' : 'Create Work Order'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
          <Wrench className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="font-display text-base font-bold text-slate-900">No work orders match the active filters</h2>
          <p className="text-xs text-slate-500 mt-1">
            Create a work order directly from a saved road inspection or click New Work Order above.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order, rankIdx) => {
            const isExpanded = expandedId === order.id;
            return (
              <div key={order.id} className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono">
                      <span className="font-semibold text-slate-800">#{rankIdx + 1}</span>
                      <span>·</span>
                      <span>{order.orderCode}</span>
                      {order.segmentCode && (
                        <>
                          <span>·</span>
                          <span>{order.segmentCode}</span>
                        </>
                      )}
                      {order.isSynthetic && (
                        <>
                          <span>·</span>
                          <span className="text-amber-700 font-sans font-medium">Synthetic</span>
                        </>
                      )}
                    </div>
                    <h2 className="font-display text-base font-bold text-slate-900 mt-1">{order.title}</h2>
                    {order.description && (
                      <p className="text-xs text-slate-600 mt-1 max-w-3xl leading-relaxed">{order.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 mt-3 text-xs text-slate-500">
                      <SeverityText severity={order.severity} />
                      <span>·</span>
                      <StatusText status={order.status} />
                      <span>·</span>
                      <span>Crew: {order.assignedTo || 'Unassigned'}</span>
                      {order.dueDate && (
                        <>
                          <span>·</span>
                          <span className="font-mono tabular-nums">Due {formatShortDate(order.dueDate)}</span>
                        </>
                      )}
                      {order.estimatedCostUsd !== null && (
                        <>
                          <span>·</span>
                          <span className="font-mono tabular-nums">
                            Est. ${order.estimatedCostUsd.toLocaleString()}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col sm:items-end gap-2.5 shrink-0">
                    <div className="text-right">
                      <div className="text-[11px] text-slate-500">Priority Score</div>
                      <div className="font-mono tabular-nums text-xl font-bold text-orange-700">
                        {order.priorityScore.toFixed(1)} <span className="text-xs font-normal text-slate-400">/ 100</span>
                      </div>
                    </div>

                    {user.role !== 'Viewer' && (
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Change status for ${order.orderCode}`}
                          disabled={updatingId === order.id}
                          value={order.status}
                          onChange={(e) => void handleStatusChange(order, e.target.value as RepairStatus)}
                          className="h-8 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-md"
                        >
                          {STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 font-mono tabular-nums">
                    Updated {formatDateTime(order.updatedAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : order.id)}
                    className="text-orange-700 font-semibold hover:underline cursor-pointer"
                  >
                    {isExpanded ? 'Hide Priority Factors & Audit Log' : 'Priority Breakdown & Audit Log'}
                  </button>
                </div>

                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-slate-100 space-y-4">
                    {user.role !== 'Viewer' && (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <label className="font-semibold text-slate-700">Reassign Crew:</label>
                        <input
                          defaultValue={order.assignedTo}
                          onBlur={(e) => {
                            if (e.target.value.trim() !== order.assignedTo) {
                              void handleAssigneeSave(order, e.target.value.trim());
                            }
                          }}
                          placeholder="Enter crew or contractor name and click away"
                          className="h-8 px-2.5 text-xs border border-slate-300 rounded-md w-64"
                        />
                      </div>
                    )}

                    {order.priorityFactors.length > 0 && (
                      <div>
                        <h3 className="text-xs font-bold text-slate-800 mb-2">Priority Score Factor Breakdown</h3>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500">
                                <th className="py-1.5 pr-3 font-semibold">Factor</th>
                                <th className="py-1.5 pr-3 font-semibold">Input</th>
                                <th className="py-1.5 pr-3 font-semibold text-right">Weight</th>
                                <th className="py-1.5 text-right font-semibold">Points</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {order.priorityFactors.map((f) => (
                                <tr key={f.factor}>
                                  <td className="py-1.5 pr-3 font-medium text-slate-900">{f.factor}</td>
                                  <td className="py-1.5 pr-3 font-mono text-slate-600">{f.rawValue}</td>
                                  <td className="py-1.5 pr-3 font-mono tabular-nums text-right text-slate-500">
                                    {f.weight}%
                                  </td>
                                  <td className="py-1.5 font-mono tabular-nums text-right font-semibold text-slate-900">
                                    +{f.points.toFixed(1)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {order.events && order.events.length > 0 && (
                      <div>
                        <h3 className="text-xs font-bold text-slate-800 mb-2">Maintenance Event Audit Trail</h3>
                        <ul className="space-y-1.5 text-xs text-slate-600">
                          {order.events.map((ev) => (
                            <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                <strong className="text-slate-800">{ev.actorName || 'User'}</strong> ·{' '}
                                {ev.fromStatus ? `${ev.fromStatus} -> ${ev.toStatus}` : ev.toStatus} — {ev.notes}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400">
                                {formatDateTime(ev.createdAt)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
