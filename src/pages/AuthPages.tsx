import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PublicLayout } from '../components/LayoutShell';
import { PasswordInput, PasswordPolicyFeedback } from '../components/PasswordInput';
import { useApp } from '../context/AppContext';
import { apiRequest, apiUrl, setInMemoryAccessToken } from '../lib/api';

function AuthCardShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <PublicLayout>
      <div className="max-w-md mx-auto px-4 py-12 sm:py-16">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-6 sm:p-8">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">{title}</h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </PublicLayout>
  );
}

export function LoginPage() {
  const { refreshSession, refreshAds, pushToast, googleOAuthConfigured, hasAdmin } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const errCode = searchParams.get('error');
    if (errCode === 'google_oauth_unconfigured') {
      return 'Google OAuth requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in server environment settings.';
    }
    return errCode ? 'Sign in failed. Please try email and password.' : null;
  });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ accessToken: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setInMemoryAccessToken(res.accessToken);
      await refreshSession();
      await refreshAds();
      pushToast({ type: 'success', title: 'Welcome back' });
      navigate('/dashboard');
    } catch (err) {
      setError((err as Error).message || 'Invalid credentials.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCardShell
      title="Sign in to your account"
      subtitle="Access your download history, daily quota, and subscription settings."
    >
      {!hasAdmin && (
        <div className="mb-5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">No administrator claimed yet</p>
            <p className="mt-0.5">
              Visit{' '}
              <Link to="/admin" className="underline font-medium">
                Admin Console
              </Link>{' '}
              to claim the first administrator account.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="login-email"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Email address
          </label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="login-password"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Password
            </label>
            <Link
              to="/forgot-password"
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="login-password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60 transition-colors"
        >
          {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{loading ? 'Signing in...' : 'Sign In'}</span>
        </button>
      </form>

      <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
        {googleOAuthConfigured ? (
          <a
            href={apiUrl('/api/auth/google')}
            className="w-full inline-flex items-center justify-center py-2.5 px-4 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Continue with Google
          </a>
        ) : (
          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
            Google OAuth activates automatically when GOOGLE_CLIENT_ID is configured.
          </p>
        )}
        <p className="text-xs text-center text-slate-600 dark:text-slate-400">
          Need an account?{' '}
          <Link to="/register" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
            Create free account
          </Link>
        </p>
      </div>
    </AuthCardShell>
  );
}

export function RegisterPage() {
  const { refreshSession, refreshAds, pushToast, googleOAuthConfigured } = useApp();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ accessToken: string; verifyPreviewUrl?: string }>(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            email,
            password,
            confirmPassword,
            acceptTerms,
          }),
        }
      );
      setInMemoryAccessToken(res.accessToken);
      await refreshSession();
      await refreshAds();
      pushToast({
        type: 'success',
        title: 'Account created',
        message: 'Welcome to Universal Downloader Pro. Free plan activated.',
      });
      if (res.verifyPreviewUrl) {
        navigate(`/dashboard?verify=${encodeURIComponent(res.verifyPreviewUrl)}`);
      } else {
        navigate('/dashboard');
      }
    } catch (err) {
      setError((err as Error).message || 'Registration failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCardShell
      title="Create your free account"
      subtitle="Unlock daily downloads, keep your download history, and manage queues."
    >
      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="reg-name"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Full name
          </label>
          <input
            id="reg-name"
            type="text"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Alex Rivera"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div>
          <label
            htmlFor="reg-email"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Email address
          </label>
          <input
            id="reg-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="alex@example.com"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div>
          <label
            htmlFor="reg-password"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Password
          </label>
          <PasswordInput
            id="reg-password"
            required
            minLength={6}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <PasswordPolicyFeedback password={password} />
        </div>

        <div>
          <label
            htmlFor="reg-confirm"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Confirm password
          </label>
          <PasswordInput
            id="reg-confirm"
            required
            minLength={6}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          {confirmPassword && confirmPassword !== password && (
            <p role="alert" className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
              Passwords do not match.
            </p>
          )}
        </div>

        <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={acceptTerms}
            onChange={(e) => setAcceptTerms(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
          />
          <span>
            I agree to the{' '}
            <Link to="/terms" className="underline text-indigo-600 dark:text-indigo-400">
              Terms of Service
            </Link>{' '}
            and{' '}
            <Link to="/privacy" className="underline text-indigo-600 dark:text-indigo-400">
              Privacy Policy
            </Link>
            .
          </span>
        </label>

        <button
          type="submit"
          disabled={loading}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60 transition-colors"
        >
          {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{loading ? 'Creating account...' : 'Create Free Account'}</span>
        </button>
      </form>

      <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
        {googleOAuthConfigured && (
          <a
            href={apiUrl('/api/auth/google')}
            className="w-full inline-flex items-center justify-center py-2.5 px-4 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Continue with Google
          </a>
        )}
        <p className="text-xs text-center text-slate-600 dark:text-slate-400">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </AuthCardShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setMessage(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCardShell
      title="Reset your password"
      subtitle="Enter your account email to receive a password reset link."
    >
      {error && (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      {message ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{message}</span>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="forgot-email"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Email address
            </label>
            <input
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60"
          >
            {loading ? 'Sending...' : 'Send Reset Instructions'}
          </button>
        </form>
      )}
    </AuthCardShell>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') || '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password, confirmPassword }),
      });
      setInMemoryAccessToken(null);
      window.history.replaceState(null, '', window.location.pathname);
      setDone(true);
      setTimeout(() => navigate('/login', { replace: true }), 1500);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCardShell title="Choose a new password" subtitle="Enter a strong password for your account.">
      {error && (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      {done ? (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-700 dark:text-emerald-300">
          Password updated successfully. Redirecting to sign in...
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="reset-pw"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              New password
            </label>
            <PasswordInput
              id="reset-pw"
              required
              minLength={6}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white"
            />
            <PasswordPolicyFeedback password={password} />
          </div>
          <div>
            <label
              htmlFor="reset-confirm"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Confirm new password
            </label>
            <PasswordInput
              id="reset-confirm"
              required
              minLength={6}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white"
            />
            {confirmPassword && confirmPassword !== password && (
              <p role="alert" className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                Passwords do not match.
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={loading || !token}
            className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60"
          >
            {loading ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      )}
    </AuthCardShell>
  );
}

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const { refreshSession } = useApp();
  const token = searchParams.get('token') || '';
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('Verifying your email address...');

  useEffect(() => {
    if (!token) {
      setStatus('error');
      setMessage('Missing verification token.');
      return;
    }
    apiRequest<{ message: string }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        setStatus('success');
        setMessage(res.message);
        await refreshSession();
      })
      .catch((err) => {
        setStatus('error');
        setMessage((err as Error).message || 'Verification failed.');
      });
  }, [refreshSession, token]);

  return (
    <AuthCardShell title="Email verification" subtitle="Confirming your account email address.">
      <div
        className={`rounded-lg border p-4 text-sm ${
          status === 'success'
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : status === 'error'
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
        }`}
      >
        {message}
      </div>
      <Link
        to="/dashboard"
        className="mt-5 block text-center py-2.5 px-4 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
      >
        Continue to Dashboard
      </Link>
    </AuthCardShell>
  );
}
