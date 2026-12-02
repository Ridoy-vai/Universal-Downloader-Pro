import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Download, ExternalLink, ShieldCheck } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { DashboardLayout } from '../components/LayoutShell';
import { useApp } from '../context/AppContext';
import { apiRequest } from '../lib/api';
import { formatBytes } from '../../shared/downloaderLogic';
import type { DownloadHistoryDTO, PlanDTO } from '../../shared/types';

export function DashboardPage() {
  const { user, quota, authLoading, logout } = useApp();
  const [searchParams] = useSearchParams();
  const verifyLink = searchParams.get('verify');

  const [recentHistory, setRecentHistory] = useState<DownloadHistoryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [activePlan, setActivePlan] = useState<PlanDTO | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }
    Promise.all([
      apiRequest<{ items: DownloadHistoryDTO[] }>('/api/downloader/history?page=1&limit=6'),
      apiRequest<{ plan: PlanDTO }>('/api/plans/subscription'),
    ])
      .then(([hist, sub]) => {
        setRecentHistory(hist.items || []);
        setActivePlan(sub.plan);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [authLoading, user]);

  if (!authLoading && !user) {
    return (
      <DashboardLayout title="User Dashboard" breadcrumb="Workspace / Account">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-8 text-center max-w-lg mx-auto my-8">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Sign in to view your personal dashboard
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Anonymous guests currently have{' '}
            <strong className="font-mono">{quota?.label || '3/3'}</strong> free downloads
            remaining. Create a free account to unlock daily quotas and persistent history.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Link
              to="/login"
              className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              Sign In
            </Link>
            <Link
              to="/register"
              className="px-5 py-2.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200"
            >
              Create Account
            </Link>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title="Overview" breadcrumb="Workspace / User Dashboard">
      <div className="space-y-6">
        {verifyLink && user && !user.emailVerified && (
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-800 dark:text-slate-200">
              <strong>Verify your email:</strong> Confirm your address to secure password resets and
              account notices.
            </div>
            <Link
              to={verifyLink}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white whitespace-nowrap"
            >
              Verify Email Now
            </Link>
          </div>
        )}

        {/* 4-Column Metric Strip */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Total Downloads</p>
            <p className="mt-2 text-2xl font-bold font-mono text-slate-900 dark:text-white">
              {user ? user.totalDownloads : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">All-time completed saves</p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Remaining Daily Quota</p>
            <p className="mt-2 text-2xl font-bold font-mono text-indigo-600 dark:text-indigo-400">
              {quota ? quota.label : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Resets daily at 00:00 UTC</p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Active Subscription</p>
            <p className="mt-2 text-2xl font-bold capitalize text-slate-900 dark:text-white">
              {user?.planTier || 'free'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Max quality: {quota?.maxAllowedQuality || '1080p'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Email Verification</p>
            <p className="mt-2 text-lg font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
              {user?.emailVerified ? (
                <>
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  <span>Verified</span>
                </>
              ) : (
                <>
                  <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                  <span>Pending</span>
                </>
              )}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
              {user?.email}
            </p>
          </div>
        </section>

        {/* User Dashboard Ad Slot */}
        <AdSlot placement="user_dashboard" />

        {/* Recent Downloads + Account Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Recent Downloads
              </h2>
              <Link
                to="/history"
                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                View full history
              </Link>
            </div>

            {loading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse"
                  />
                ))}
              </div>
            ) : recentHistory.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No downloads recorded yet
                </p>
                <Link
                  to="/"
                  className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Start First Download</span>
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {recentHistory.map((item) => (
                  <div key={item.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p
                        title={item.title}
                        className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate"
                      >
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.platform} · <span className="font-mono uppercase">{item.format}</span>{' '}
                        {item.quality} ·{' '}
                        <span className="font-mono">{formatBytes(item.fileSizeBytes)}</span>
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium shrink-0 ${
                        item.status === 'completed'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {item.status === 'completed' ? 'Completed' : item.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <aside className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Account & Plan Info
            </h2>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Name</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">{user?.fullName}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Plan Tier</dt>
                <dd className="font-medium capitalize text-slate-900 dark:text-slate-100">
                  {activePlan?.name || user?.planTier}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Concurrent Jobs</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-100">
                  {activePlan?.maxConcurrentDownloads ?? 2}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Batch Queue</dt>
                <dd className="text-slate-900 dark:text-slate-100">
                  {activePlan?.batchDownloadEnabled ? 'Enabled' : 'Upgrade required'}
                </dd>
              </div>
            </dl>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <Link
                to="/subscription"
                className="flex items-center justify-between w-full px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span>Manage Subscription</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
              <Link
                to="/settings"
                className="flex items-center justify-between w-full px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span>Profile & Security</span>
                <ShieldCheck className="w-3.5 h-3.5" />
              </Link>
              <button
                type="button"
                onClick={logout}
                className="w-full px-3 py-2 text-xs font-medium rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-left"
              >
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      </div>
    </DashboardLayout>
  );
}
