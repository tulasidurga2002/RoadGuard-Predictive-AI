import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck, Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import type { UserProfile, UserRole } from '../shared/types';

interface AuthScreenProps {
  onAuthenticated: (user: UserProfile, token: string) => void;
}

interface AuthStatusResponse {
  hasUsers: boolean;
  needsFirstAdminSetup: boolean;
  vision: {
    configured: boolean;
    mode: string;
    provider: string;
  };
  smtpConfigured: boolean;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organization, setOrganization] = useState('');
  const [role, setRole] = useState<UserRole>('Inspector');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<AuthStatusResponse>('/api/auth/status')
      .then((res) => {
        setStatus(res);
        if (res.needsFirstAdminSetup) {
          setMode('register');
          setRole('Admin');
        }
      })
      .catch(() => {
        // leave default login state if status check fails
      });
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'register') {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
          method: 'POST',
          body: {
            fullName,
            email,
            password,
            organization,
            role: status?.needsFirstAdminSetup ? 'Admin' : role,
          },
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      } else {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: { email, password },
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 grid lg:grid-cols-12">
      {/* Left Architectural Dark Navy Brand Panel */}
      <div className="lg:col-span-5 bg-[#0B1220] text-white p-8 lg:p-12 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight">RoadGuard Predictive AI</span>
          </div>

          <h1 className="font-display text-3xl lg:text-4xl font-bold tracking-tight mt-12 leading-tight text-white">
            Detect Early. Predict Risk. Protect Roads.
          </h1>
          <p className="mt-4 text-slate-300 text-sm leading-relaxed max-w-md">
            Smart-city pavement inspection, computer vision defect localization, GIS corridor mapping, and transparent
            maintenance prioritization built for civil engineering operations.
          </p>

          <div className="mt-10 space-y-5 border-t border-slate-800 pt-8">
            <div>
              <h2 className="text-sm font-semibold text-white">Server-Side Vision & Severity Rules</h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Separates model detection confidence from deterministic physical severity tiers and requires human
                engineering verification prior to dispatch.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Honest Predictive Triage</h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Issues trend projections only when sufficient longitudinal inspections exist; otherwise presents an
                explainable provisional risk rubric.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Role-Based Access Control</h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Scrypt-hashed credentials and session verification with distinct Admin, Inspector, and Viewer
                permissions.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-slate-800 text-xs text-slate-400 space-y-1.5">
          <div>
            Vision Backend:{' '}
            <span className="text-slate-200 font-medium">
              {status ? status.vision.provider : 'Checking backend status...'}
            </span>
          </div>
          <div>
            Email / Password Reset:{' '}
            <span className="text-slate-300">
              {status?.smtpConfigured
                ? 'SMTP provider configured'
                : 'External SMTP not configured (see README for setup)'}
            </span>
          </div>
        </div>
      </div>

      {/* Right Authentication Form Panel */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          {status?.needsFirstAdminSetup && (
            <div className="mb-6 p-4 rounded-lg bg-orange-50 border border-orange-200 text-orange-950 text-xs leading-relaxed">
              <div className="font-semibold flex items-center gap-1.5 mb-1">
                <CheckCircle2 className="w-4 h-4 text-orange-600 shrink-0" />
                First-Run Administrator Setup
              </div>
              No user accounts exist in the database yet. Register below to claim the initial{' '}
              <strong>Admin</strong> account for this deployment.
            </div>
          )}

          {/* Segmented Mode Switch */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-6" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create Account
            </button>
          </div>

          <h2 className="font-display text-xl font-bold text-slate-900">
            {mode === 'login'
              ? 'Sign in to your workspace'
              : status?.needsFirstAdminSetup
                ? 'Initialize Administrator Account'
                : 'Register a RoadGuard account'}
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {mode === 'login'
              ? 'Authenticate against the backend database with your registered credentials.'
              : 'Passwords are salted and hashed with scrypt on the server.'}
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="auth-fullname" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    minLength={2}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                  />
                </div>

                <div>
                  <label htmlFor="auth-org" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Agency / Department <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    id="auth-org"
                    type="text"
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    placeholder="Municipal Public Works"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                  />
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Work Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="inspector@cityworks.gov"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === 'register' ? 8 : 1}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'At least 8 characters with letters & numbers' : 'Enter your password'}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
              />
            </div>

            {mode === 'register' && !status?.needsFirstAdminSetup && (
              <div>
                <label htmlFor="auth-role" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Account Role
                </label>
                <select
                  id="auth-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                >
                  <option value="Inspector">Inspector — Run inspections, manage work orders</option>
                  <option value="Viewer">Viewer — Read-only analytics, map, and exports</option>
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Admin privileges are granted by an existing Administrator in Settings.
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 px-4 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              <span>
                {loading
                  ? 'Authenticating...'
                  : mode === 'login'
                    ? 'Sign In'
                    : status?.needsFirstAdminSetup
                      ? 'Create Admin Account'
                      : 'Create Account'}
              </span>
            </button>
          </form>

          <p className="mt-6 text-[11px] text-slate-500 leading-relaxed">
            Session tokens are kept strictly in browser memory for security and automatically revoked upon logout.
            External email verification and password reset require configuring SMTP credentials in{' '}
            <code className="font-mono text-slate-700">.env</code>.
          </p>
        </div>
      </div>
    </div>
  );
}
