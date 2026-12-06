import { useEffect, useState } from 'react';
import {
  Bell,
  Camera,
  FileBarChart2,
  History,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  Settings,
  ShieldCheck,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { DashboardView } from './components/DashboardView';
import { HistoryView } from './components/HistoryView';
import { InspectView } from './components/InspectView';
import { MapView } from './components/MapView';
import { PredictiveView } from './components/PredictiveView';
import { ReportsView } from './components/ReportsView';
import { formatDateTime } from './components/SeverityLabel';
import { SettingsView } from './components/SettingsView';
import { WorkOrdersView } from './components/WorkOrdersView';
import { apiRequest, setAuthToken } from './lib/api';
import { DEFAULT_APP_SETTINGS } from './shared/scoring';
import type { AppSettingsConfig, NotificationItem, UserProfile } from './shared/types';

type NavTab =
  | 'dashboard'
  | 'inspect'
  | 'map'
  | 'predictive'
  | 'work-orders'
  | 'history'
  | 'reports'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'inspect', label: 'Inspect Media', icon: Camera },
  { id: 'map', label: 'GIS Defect Map', icon: MapIcon },
  { id: 'predictive', label: 'Predictive Risk', icon: TrendingUp },
  { id: 'work-orders', label: 'Work Orders', icon: Wrench },
  { id: 'history', label: 'Inspection History', icon: History },
  { id: 'reports', label: 'Reports & Export', icon: FileBarChart2 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettingsConfig>(DEFAULT_APP_SETTINGS);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifStatusNote, setNotifStatusNote] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  async function loadUserWorkspaceData() {
    try {
      const [settingsRes, notifRes] = await Promise.all([
        apiRequest<{ settings: AppSettingsConfig }>('/api/settings'),
        apiRequest<{
          notifications: NotificationItem[];
          unreadCount: number;
          emailSmsDeliveryStatus: string;
        }>('/api/notifications'),
      ]);
      setSettings(settingsRes.settings);
      setNotifications(notifRes.notifications);
      setUnreadCount(notifRes.unreadCount);
      setNotifStatusNote(notifRes.emailSmsDeliveryStatus);
    } catch {
      // ignore background load failure
    }
  }

  useEffect(() => {
    if (user) {
      void loadUserWorkspaceData();
    }
  }, [user, refreshTick]);

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // proceed with client logout
    }
    setAuthToken(null);
    setUser(null);
    setActiveTab('dashboard');
    setNotifOpen(false);
  }

  async function handleMarkRead(id: string) {
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'PATCH' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // ignore
    }
  }

  async function handleMarkAllRead() {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(loggedUser, token) => {
          setAuthToken(token);
          setUser(loggedUser);
        }}
      />
    );
  }

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Dashboard';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Dark Navy Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 bg-[#0B1220] text-slate-200 flex flex-col justify-between transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex flex-col min-h-0">
          <div className="h-16 px-5 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-md bg-orange-600 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-white" />
              </div>
              <span className="font-display text-sm font-bold text-white tracking-tight truncate">
                RoadGuard AI
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="p-3 space-y-1 overflow-y-auto" aria-label="Primary Navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full h-10 px-3 rounded-lg text-xs font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-orange-600 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Account Footer inside Sidebar */}
        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{user.fullName}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {user.role} · {user.email}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full h-9 px-3 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Viewport Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Top Navigation Header */}
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="hidden sm:inline font-medium text-slate-400">RoadGuard Predictive AI</span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900 truncate">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Functional Notifications Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="relative h-9 w-9 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center justify-center text-slate-700 cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">In-App Alerts</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleMarkAllRead()}
                        className="text-[11px] font-semibold text-orange-700 hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No alerts yet. High-severity detections and work-order updates appear here.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => void handleMarkRead(n.id)}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors cursor-pointer ${
                            n.isRead ? 'opacity-70' : 'bg-orange-50/40'
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-900">{n.title}</div>
                          <div className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">{n.message}</div>
                          <div className="text-[10px] font-mono text-slate-400 mt-1">
                            {formatDateTime(n.createdAt)}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                  {notifStatusNote && (
                    <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 text-[10px] text-slate-500">
                      {notifStatusNote}
                    </div>
                  )}
                </div>
              )}
            </div>

            {user.role !== 'Viewer' && activeTab !== 'inspect' && (
              <button
                type="button"
                onClick={() => setActiveTab('inspect')}
                className="h-9 px-3.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                New Inspection
              </button>
            )}
          </div>
        </header>

        {/* Main Active View */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView user={user} onNavigate={(tab) => setActiveTab(tab as NavTab)} />
          )}
          {activeTab === 'inspect' && (
            <InspectView
              user={user}
              settings={settings}
              onInspectionSaved={() => setRefreshTick((t) => t + 1)}
              onNavigate={(tab) => setActiveTab(tab as NavTab)}
            />
          )}
          {activeTab === 'map' && <MapView user={user} settings={settings} />}
          {activeTab === 'predictive' && (
            <PredictiveView user={user} onNavigate={(tab) => setActiveTab(tab as NavTab)} />
          )}
          {activeTab === 'work-orders' && <WorkOrdersView user={user} />}
          {activeTab === 'history' && (
            <HistoryView user={user} onNavigate={(tab) => setActiveTab(tab as NavTab)} />
          )}
          {activeTab === 'reports' && <ReportsView />}
          {activeTab === 'settings' && (
            <SettingsView
              user={user}
              settings={settings}
              onUserUpdated={setUser}
              onSettingsUpdated={setSettings}
            />
          )}
        </main>
      </div>
    </div>
  );
}
