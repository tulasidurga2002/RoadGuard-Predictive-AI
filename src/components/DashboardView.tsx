import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Camera, Database, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { DashboardMetrics, UserProfile } from '../shared/types';
import { SeverityText, StatusText, formatDateTime } from './SeverityLabel';

interface DashboardViewProps {
  user: UserProfile;
  onNavigate: (tab: string) => void;
}

export function DashboardView({ user, onNavigate }: DashboardViewProps) {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadMetrics() {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<DashboardMetrics>('/api/dashboard/metrics');
      setMetrics(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMetrics();
  }, []);

  async function handleSeedSynthetic() {
    setSeeding(true);
    setError(null);
    try {
      await apiRequest('/api/admin/seed-synthetic', { method: 'POST' });
      await loadMetrics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load synthetic dataset.');
    } finally {
      setSeeding(false);
    }
  }

  if (loading && !metrics) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-lg p-5 animate-pulse">
              <div className="h-3 w-24 bg-slate-200 rounded" />
              <div className="h-7 w-16 bg-slate-200 rounded mt-4" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
          <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !metrics) {
    return (
      <div className="bg-white border border-red-200 rounded-lg p-6 text-sm text-red-800 flex items-center justify-between gap-4">
        <span>{error}</span>
        <button
          type="button"
          onClick={() => void loadMetrics()}
          className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
        >
          Retry
        </button>
      </div>
    );
  }

  const m = metrics!;
  const isEmpty = m.totalInspections === 0 && m.totalWorkOrders === 0;

  const severityChartData = [
    { name: 'Low Risk', count: m.severityDistribution.Low, color: '#16A34A' },
    { name: 'Medium Risk', count: m.severityDistribution.Medium, color: '#D97706' },
    { name: 'High Risk', count: m.severityDistribution.High, color: '#DC2626' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Infrastructure Overview</h1>
          <p className="text-xs text-slate-500 mt-1">
            All metrics below are computed live from persisted inspection, defect, and maintenance database records.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void loadMetrics()}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          {user.role !== 'Viewer' && (
            <button
              type="button"
              onClick={() => onNavigate('inspect')}
              className="h-9 px-4 text-xs font-semibold text-white bg-orange-600 rounded-lg hover:bg-orange-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5" />
              Run Inspection
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>
      )}

      {m.syntheticRecordsCount > 0 && (
        <div className="p-3.5 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
          <span>
            Database currently includes <strong className="font-mono tabular-nums">{m.syntheticRecordsCount}</strong>{' '}
            clearly labelled <strong>[Synthetic]</strong> evaluation inspection record(s) alongside live inspections.
          </span>
          {user.role === 'Admin' && (
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-orange-700 font-semibold hover:underline cursor-pointer whitespace-nowrap"
            >
              Manage synthetic data in Settings
            </button>
          )}
        </div>
      )}

      {/* Empty Database State */}
      {isEmpty && (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
          <div className="w-12 h-12 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center mx-auto mb-4">
            <Database className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-bold text-slate-900">No inspection records stored yet</h2>
          <p className="text-sm text-slate-600 mt-2 max-w-lg mx-auto">
            RoadGuard never fabricates live dashboard numbers. Upload a road surface image or video to record your
            first real inspection, or load the clearly labelled synthetic test dataset to explore longitudinal
            deterioration forecasting, GIS mapping, and work-order prioritization.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {user.role !== 'Viewer' && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('inspect')}
                  className="h-10 px-5 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Start First Road Inspection
                </button>
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void handleSeedSynthetic()}
                  className="h-10 px-5 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  {seeding ? 'Loading Synthetic Records...' : 'Load Sample Synthetic Dataset'}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Total Inspections</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-2">{m.totalInspections}</div>
          <div className="text-xs text-slate-500 mt-2 tabular-nums">
            {m.verifiedInspectionsCount} human-verified
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Detected Defects</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-2">{m.totalDefects}</div>
          <div className="text-xs text-slate-500 mt-2 tabular-nums">
            {m.severityDistribution.High} high-severity records
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">High-Risk Road Segments</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-red-700 mt-2">{m.highRiskSegments}</div>
          <div className="text-xs text-slate-500 mt-2">Active unresolved corridors</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Pending Maintenance</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-amber-700 mt-2">{m.pendingMaintenance}</div>
          <div className="text-xs text-slate-500 mt-2 tabular-nums">
            of {m.totalWorkOrders} work orders
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Repair Completion</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-emerald-700 mt-2">
            {m.repairCompletionRate.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-500 mt-2 tabular-nums">
            {m.resolvedWorkOrders} resolved orders
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900">Severity Distribution</h2>
              <p className="text-xs text-slate-500 mt-0.5">Inspection count by classified severity tier</p>
            </div>
          </div>
          {m.totalInspections === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-400">
              No inspection severity data yet.
            </div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={severityChartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#F8FAFC',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                    {severityChartData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900">Damage & Risk Trends</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Daily detected defects and mean composite risk score across recorded inspections
              </p>
            </div>
          </div>
          {m.damageTrends.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-400">
              Trend timeline will populate as inspections are recorded.
            </div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={m.damageTrends} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#F8FAFC',
                      fontSize: '12px',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="avgRiskScore"
                    name="Avg Risk Score"
                    stroke="#EA580C"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="defects"
                    name="Detected Defects"
                    stroke="#0F172A"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Defect Classes + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-sm font-bold text-slate-900">Defect Class Breakdown</h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">RDD2022 pavement distress categories observed</p>
          {m.defectClassDistribution.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">No localized defects stored yet.</p>
          ) : (
            <div className="space-y-3">
              {m.defectClassDistribution.map((item) => {
                const pct = m.totalDefects > 0 ? Math.round((item.count / m.totalDefects) * 100) : 0;
                return (
                  <div key={item.defectClass}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-medium text-slate-700">{item.label}</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {item.count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-xs overflow-hidden">
                      <div className="h-full bg-slate-900" style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900">Recent Operational Activity</h2>
              <p className="text-xs text-slate-500 mt-0.5">Latest recorded inspections and maintenance work orders</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-semibold text-orange-700 hover:underline cursor-pointer whitespace-nowrap"
            >
              View full history
            </button>
          </div>

          {m.recentActivity.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No recent activity. Inspections and work-order updates will appear here.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 pr-4 font-semibold">Record</th>
                    <th className="py-2.5 pr-4 font-semibold">Severity</th>
                    <th className="py-2.5 pr-4 font-semibold">Status</th>
                    <th className="py-2.5 text-right font-semibold">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {m.recentActivity.map((act) => (
                    <tr key={`${act.type}-${act.id}`} className="hover:bg-slate-50">
                      <td className="py-3 pr-4">
                        <div className="font-medium text-slate-900">{act.title}</div>
                        <div className="text-slate-500 mt-0.5">
                          {act.type === 'inspection' ? 'Inspection' : 'Work Order'} · {act.subtitle}
                          {act.isSynthetic ? ' · Synthetic' : ''}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <SeverityText severity={act.severity} />
                      </td>
                      <td className="py-3 pr-4">
                        <StatusText status={act.status} />
                      </td>
                      <td className="py-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(act.timestamp)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Engineering Notice */}
      <div className="p-4 rounded-lg bg-white border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <span>
          Automated defect detections, severity scores, and deterioration projections are decision-support estimates
          requiring human civil engineering verification before dispatching field repair crews.
        </span>
      </div>
    </div>
  );
}
