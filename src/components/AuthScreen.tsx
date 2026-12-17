import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck, Lock, AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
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
  const [showPassword, setShowPassword] = useState(false);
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
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-md">
        {/* Centered Brand Header */}
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-11 h-11 rounded-xl bg-orange-600 flex items-center justify-center shadow-xs mb-3">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            RoadGuard Predictive AI
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Road Damage Detection & Predictive Maintenance Platform
          </p>
        </div>

        {/* Authentication Card */}
        <div className="w-full bg-white border border-slate-200 rounded-xl shadow-xs p-6 sm:p-8">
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
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters with letters & numbers' : 'Enter your password'}
                  className="w-full h-10 pl-3 pr-10 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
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

          <p className="mt-5 text-[11px] text-slate-500 leading-relaxed text-center">
            Session tokens are kept strictly in browser memory and revoked upon logout.
          </p>
        </div>

        <div className="mt-4 text-center text-[11px] text-slate-400">
          Vision Backend:{' '}
          <span className="text-slate-600 font-medium">
            {status ? status.vision.provider : 'Checking backend status...'}
          </span>
        </div>
      </div>
    </div>
  );
}
