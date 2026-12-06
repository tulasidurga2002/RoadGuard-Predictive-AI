import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Database, Shield, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AppSettingsConfig, AuditLogEntry, UserProfile, UserRole } from '../shared/types';
import { formatDateTime } from './SeverityLabel';

interface SettingsViewProps {
  user: UserProfile;
  settings: AppSettingsConfig;
  onUserUpdated: (user: UserProfile) => void;
  onSettingsUpdated: (settings: AppSettingsConfig) => void;
}

export function SettingsView({ user, settings, onUserUpdated, onSettingsUpdated }: SettingsViewProps) {
  const [fullName, setFullName] = useState(user.fullName);
  const [organization, setOrganization] = useState(user.organization);
  const [notifyHigh, setNotifyHigh] = useState(user.notifyHighSeverity);
  const [notifyWo, setNotifyWo] = useState(user.notifyWorkOrders);
  const [notifyOverdue, setNotifyOverdue] = useState(user.notifyOverdue);

  const [cfg, setCfg] = useState<AppSettingsConfig>(settings);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCfg(settings);
  }, [settings]);

  useEffect(() => {
    if (user.role === 'Admin') {
      Promise.all([
        apiRequest<{ users: UserProfile[] }>('/api/admin/users'),
        apiRequest<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs'),
      ])
        .then(([uRes, lRes]) => {
          setUsersList(uRes.users);
          setAuditLogs(lRes.logs);
        })
        .catch(() => {});
    }
  }, [user.role]);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/profile', {
        method: 'PATCH',
        body: {
          fullName,
          organization,
          notifyHighSeverity: notifyHigh,
          notifyWorkOrders: notifyWo,
          notifyOverdue,
        },
      });
      onUserUpdated(res.user);
      setMessage('Profile and in-app notification preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSavePlatformSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ settings: AppSettingsConfig }>('/api/settings', {
        method: 'PATCH',
        body: cfg,
      });
      onSettingsUpdated(res.settings);
      setMessage('Platform detection thresholds, priority weights, and map defaults updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save platform configuration.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRoleChange(targetId: string, role: UserRole) {
    setError(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>(`/api/admin/users/${targetId}/role`, {
        method: 'PATCH',
        body: { role },
      });
      setUsersList((prev) => prev.map((u) => (u.id === targetId ? res.user : u)));
      setMessage(`Updated role for ${res.user.email} to ${role}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update user role.');
    }
  }

  async function handleSeedSynthetic() {
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ alreadySeeded: boolean; inspectionsCreated: number }>('/api/admin/seed-synthetic', {
        method: 'POST',
      });
      setMessage(
        res.alreadySeeded
          ? 'Synthetic test dataset is already present in the database.'
          : `Loaded synthetic evaluation dataset (${res.inspectionsCreated} clearly labelled records).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load synthetic records.');
    }
  }

  async function handleClearSynthetic() {
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/api/admin/seed-synthetic', { method: 'DELETE' });
      setMessage('All synthetic test records have been removed from the database.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove synthetic records.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Settings & Administration</h1>
        <p className="text-xs text-slate-500 mt-1">
          Configure account preferences, computer vision confidence cutoffs, maintenance prioritization weights, and
          role-based access.
        </p>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}
      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {/* Profile & Notification Preferences (All Roles) */}
      <form onSubmit={handleSaveProfile} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h2 className="font-display text-base font-bold text-slate-900">Profile & In-App Alerts</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Organization</label>
            <input
              value={organization}
              onChange={(e) => setOrganization(e.target.value)}
              className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Role</label>
            <input
              disabled
              value={`${user.role} (${user.email})`}
              className="w-full h-9 px-3 text-xs bg-slate-100 text-slate-600 border border-slate-200 rounded-lg"
            />
          </div>
        </div>

        <div className="pt-2 space-y-2 text-xs">
          <div className="font-semibold text-slate-700">In-App Notification Subscriptions</div>
          <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
            <input type="checkbox" checked={notifyHigh} onChange={(e) => setNotifyHigh(e.target.checked)} />
            Alert on newly detected High-severity road damage
          </label>
          <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
            <input type="checkbox" checked={notifyWo} onChange={(e) => setNotifyWo(e.target.checked)} />
            Alert on maintenance work-order creation and status changes
          </label>
          <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
            <input type="checkbox" checked={notifyOverdue} onChange={(e) => setNotifyOverdue(e.target.checked)} />
            Alert on overdue inspection and maintenance deadlines
          </label>
          <p className="text-[11px] text-slate-500">
            Email and SMS dispatch are disabled unless an external SMTP/SMS provider is configured in server
            environment variables.
          </p>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="h-9 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            Save Profile Preferences
          </button>
        </div>
      </form>

      {/* Admin-Only Platform Configuration */}
      {user.role === 'Admin' ? (
        <>
          <form onSubmit={handleSavePlatformSettings} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-orange-600" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Detection Thresholds, Priority Weights & Map Defaults (Admin)
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Min Confidence Cutoff (0.05–0.95)</label>
                <input
                  type="number"
                  step="0.05"
                  min={0.05}
                  max={0.95}
                  value={cfg.detection.minConfidenceThreshold}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      detection: { ...cfg.detection, minConfidenceThreshold: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-3 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Medium Severity Score Cutoff</label>
                <input
                  type="number"
                  min={10}
                  max={60}
                  value={cfg.detection.mediumSeverityScoreCutoff}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      detection: { ...cfg.detection, mediumSeverityScoreCutoff: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-3 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">High Severity Score Cutoff</label>
                <input
                  type="number"
                  min={40}
                  max={95}
                  value={cfg.detection.highSeverityScoreCutoff}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      detection: { ...cfg.detection, highSeverityScoreCutoff: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-3 font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs pt-2 border-t border-slate-100">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Severity Weight</label>
                <input
                  type="number"
                  value={cfg.prioritization.severityWeight}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      prioritization: { ...cfg.prioritization, severityWeight: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-2.5 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Confidence Wt</label>
                <input
                  type="number"
                  value={cfg.prioritization.confidenceWeight}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      prioritization: { ...cfg.prioritization, confidenceWeight: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-2.5 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Traffic AADT Wt</label>
                <input
                  type="number"
                  value={cfg.prioritization.trafficWeight}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      prioritization: { ...cfg.prioritization, trafficWeight: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-2.5 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Recurrence Wt</label>
                <input
                  type="number"
                  value={cfg.prioritization.recurrenceWeight}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      prioritization: { ...cfg.prioritization, recurrenceWeight: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-2.5 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Drainage/Env Wt</label>
                <input
                  type="number"
                  value={cfg.prioritization.weatherDrainageWeight}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      prioritization: { ...cfg.prioritization, weatherDrainageWeight: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-2.5 font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs pt-2 border-t border-slate-100">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Default Map Latitude</label>
                <input
                  type="number"
                  step="any"
                  value={cfg.mapDefaults.centerLat}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      mapDefaults: { ...cfg.mapDefaults, centerLat: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-3 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Default Map Longitude</label>
                <input
                  type="number"
                  step="any"
                  value={cfg.mapDefaults.centerLng}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      mapDefaults: { ...cfg.mapDefaults, centerLng: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-3 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Default Map Zoom (2–18)</label>
                <input
                  type="number"
                  min={2}
                  max={18}
                  value={cfg.mapDefaults.zoom}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      mapDefaults: { ...cfg.mapDefaults, zoom: Number(e.target.value) },
                    })
                  }
                  className="w-full h-9 px-3 font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="h-9 px-4 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg cursor-pointer"
              >
                Save Platform Configuration
              </button>
            </div>
          </form>

          {/* Synthetic Test Data Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Database className="w-4 h-4 text-slate-600" />
                Synthetic Evaluation Dataset
              </h2>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                Seed or remove clearly tagged <code className="font-mono">[Synthetic]</code> corridors, longitudinal
                inspections, and work orders to test forecasts and reports without affecting real inspection records.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleSeedSynthetic()}
                className="h-9 px-4 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Load Synthetic Records
              </button>
              <button
                type="button"
                onClick={() => void handleClearSynthetic()}
                className="h-9 px-4 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove Synthetic Records
              </button>
            </div>
          </div>

          {/* Role Management */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900">User Role Management (RBAC)</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-semibold">User</th>
                    <th className="py-2 pr-4 font-semibold">Email</th>
                    <th className="py-2 pr-4 font-semibold">Organization</th>
                    <th className="py-2 text-right font-semibold">Role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usersList.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2.5 pr-4 font-semibold text-slate-900">{u.fullName}</td>
                      <td className="py-2.5 pr-4 font-mono text-slate-600">{u.email}</td>
                      <td className="py-2.5 pr-4 text-slate-600">{u.organization || '—'}</td>
                      <td className="py-2.5 text-right">
                        <select
                          disabled={u.id === user.id}
                          value={u.role}
                          onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                          className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-100"
                        >
                          <option value="Admin">Admin</option>
                          <option value="Inspector">Inspector</option>
                          <option value="Viewer">Viewer</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Audit Logs */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
            <h2 className="font-display text-base font-bold text-slate-900">Security & Activity Audit Log</h2>
            <div className="overflow-x-auto max-h-64">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-semibold">Timestamp</th>
                    <th className="py-2 pr-3 font-semibold">Actor</th>
                    <th className="py-2 pr-3 font-semibold">Action</th>
                    <th className="py-2 font-semibold">Entity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 pr-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="py-2 pr-3 text-slate-800">{log.userName}</td>
                      <td className="py-2 pr-3 font-mono text-slate-700">{log.action}</td>
                      <td className="py-2 font-mono text-slate-500">
                        {log.entityType} {log.entityId ? `· ${log.entityId.slice(0, 8)}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-600">
          Platform thresholds, priority scoring weights, user roles, and audit logs require{' '}
          <strong>Admin</strong> privileges.
        </div>
      )}
    </div>
  );
}
