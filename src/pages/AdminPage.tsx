import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Globe,
  Loader2,
  Megaphone,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TestAdPreview } from '../components/AdSlot';
import {
  useAdConfiguration,
  useAdSenseScriptStatus,
} from '../components/AdProvider';
import { DashboardLayout } from '../components/LayoutShell';
import { PasswordInput, PasswordPolicyFeedback } from '../components/PasswordInput';
import { useApp } from '../context/AppContext';
import { apiRequest } from '../lib/api';
import {
  getAdminHistoryRange,
  getAdminHistoryViewState,
  normalizeAdminHistoryPage,
} from '../lib/adminHistory';
import { formatBytes } from '../../shared/downloaderLogic';
import {
  AD_PLACEMENT_DETAILS,
  AD_SLOT_ENV_KEYS,
  AD_SLOT_PLACEMENTS,
  isValidAdSlotId,
  isValidPublisherId,
} from '../lib/ads/config';
import type {
  AdModeOverride,
  AdSlotPlacement,
  AdminOverviewStats,
  DownloadHistoryDTO,
  HostingCapabilitiesInfo,
  PlanDTO,
  PublicUser,
  SystemSettingsDTO,
  VideoQuality,
} from '../../shared/types';

type AdminTab = 'overview' | 'users' | 'downloads' | 'ads' | 'settings';
type PendingHistoryAction =
  | { kind: 'record'; record: DownloadHistoryDTO }
  | { kind: 'all' };

export function AdminPage() {
  const { user, hasAdmin, authLoading, refreshSession, refreshAds, pushToast } = useApp();
  const adConfiguration = useAdConfiguration();
  const adSenseScriptStatus = useAdSenseScriptStatus();
  const [tab, setTab] = useState<AdminTab>('overview');

  // First-run admin claim state
  const [claimName, setClaimName] = useState('');
  const [claimEmail, setClaimEmail] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [claiming, setClaiming] = useState(false);

  // Admin workspace data
  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [capabilities, setCapabilities] = useState<HostingCapabilitiesInfo | null>(null);
  const [settings, setSettings] = useState<SystemSettingsDTO | null>(null);
  const [plans, setPlans] = useState<PlanDTO[]>([]);
  const [usersList, setUsersList] = useState<PublicUser[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [historyList, setHistoryList] = useState<DownloadHistoryDTO[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyLimit, setHistoryLimit] = useState(10);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyWarning, setHistoryWarning] = useState<string | null>(null);
  const [pendingHistoryAction, setPendingHistoryAction] =
    useState<PendingHistoryAction | null>(null);
  const [historyActionBusy, setHistoryActionBusy] = useState(false);
  const historyActionInFlight = useRef(false);
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async () => {
    if (user?.role !== 'admin') {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [ov, usr] = await Promise.all([
        apiRequest<{
          stats: AdminOverviewStats;
          capabilities?: HostingCapabilitiesInfo;
          settings: SystemSettingsDTO;
          plans: PlanDTO[];
        }>('/api/admin/overview'),
        apiRequest<{ users: PublicUser[] }>(
          `/api/admin/users?search=${encodeURIComponent(userSearch)}`
        ),
      ]);
      setStats(ov.stats);
      setCapabilities(ov.capabilities || null);
      setSettings(ov.settings);
      setPlans(ov.plans);
      setUsersList(usr.users || []);
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed to load admin data', message: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, [pushToast, user?.role, userSearch]);

  const loadHistory = useCallback(async (page = historyPage, limit = historyLimit) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(limit) });
      const payload = await apiRequest<unknown>(`/api/admin/history?${params.toString()}`);
      const result = normalizeAdminHistoryPage(payload, page, limit);
      setHistoryList(result.records);
      setHistoryTotal(result.total);
      setHistoryPage(result.page);
      setHistoryLimit(result.limit);
      setHistoryWarning(result.warning);
    } catch (err) {
      setHistoryError((err as Error).message || 'Failed to load download history.');
      setHistoryWarning(null);
    } finally {
      setHistoryLoading(false);
    }
  }, [historyLimit, historyPage]);

  useEffect(() => {
    if (!authLoading) {
      loadOverview();
    }
  }, [authLoading, loadOverview]);

  useEffect(() => {
    if (!authLoading && user?.role === 'admin' && tab === 'downloads') {
      void loadHistory(historyPage, historyLimit);
    }
  }, [authLoading, historyLimit, historyPage, loadHistory, tab, user?.role]);

  async function handleHistoryAction() {
    const action = pendingHistoryAction;
    if (!action || historyActionInFlight.current) return;

    historyActionInFlight.current = true;
    setHistoryActionBusy(true);
    try {
      if (action.kind === 'record') {
        const result = await apiRequest<{ deletedCount: number; total: number }>(
          `/api/admin/history/${encodeURIComponent(action.record.id)}`,
          { method: 'DELETE' }
        );
        const nextTotalPages = Math.max(1, Math.ceil(result.total / historyLimit));
        setHistoryList((previous) =>
          previous.filter((record) => record.id !== action.record.id)
        );
        setHistoryTotal(result.total);
        setHistoryWarning(null);
        if (historyPage > nextTotalPages) setHistoryPage(nextTotalPages);
        pushToast({ type: 'success', title: 'History record deleted' });
      } else {
        const result = await apiRequest<{ deletedCount: number; total: number }>(
          '/api/admin/history',
          { method: 'DELETE' }
        );
        setHistoryList([]);
        setHistoryTotal(result.total);
        setHistoryWarning(null);
        setHistoryPage(1);
        pushToast({
          type: 'success',
          title: 'History cleared',
          message: `${result.deletedCount} history record(s) deleted.`,
        });
        if (result.total > 0) await loadHistory(1, historyLimit);
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: action.kind === 'all' ? 'Could not clear history' : 'Could not delete history record',
        message: (err as Error).message,
      });
      await loadHistory(historyPage, historyLimit);
    } finally {
      historyActionInFlight.current = false;
      setHistoryActionBusy(false);
      setPendingHistoryAction(null);
    }
  }

  async function handleClaimAdmin(e: React.FormEvent) {
    e.preventDefault();
    setClaiming(true);
    try {
      await apiRequest('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: JSON.stringify({
          fullName: claimName,
          email: claimEmail,
          password: claimPassword,
        }),
      });
      await refreshSession();
      pushToast({ type: 'success', title: 'Administrator account claimed' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Setup failed', message: (err as Error).message });
    } finally {
      setClaiming(false);
    }
  }

  async function handleUpdateUser(
    targetId: string,
    patch: Partial<{ status: 'active' | 'blocked'; role: 'user' | 'admin'; planTier: 'free' | 'premium' | 'pro' }>
  ) {
    try {
      const res = await apiRequest<{ user: PublicUser }>(`/api/admin/users/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setUsersList((prev) => prev.map((u) => (u.id === targetId ? res.user : u)));
      pushToast({ type: 'success', title: 'User updated' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update rejected', message: (err as Error).message });
    }
  }

  async function handleSaveSettings(patch: Partial<SystemSettingsDTO>) {
    try {
      const res = await apiRequest<{ settings: SystemSettingsDTO }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSettings(res.settings);
      await refreshSession();
      await refreshAds();
      pushToast({ type: 'success', title: 'System settings saved' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Save failed', message: (err as Error).message });
    }
  }

  async function handleSavePlan(planId: string, patch: Partial<PlanDTO>) {
    try {
      const res = await apiRequest<{ plan: PlanDTO }>(`/api/admin/plans/${planId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setPlans((prev) => prev.map((p) => (p.id === planId ? res.plan : p)));
      pushToast({ type: 'success', title: `${res.plan.name} plan updated` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Plan update failed', message: (err as Error).message });
    }
  }

  // First-run Admin Claim screen
  if (!authLoading && !hasAdmin) {
    return (
      <DashboardLayout title="First-Run Admin Setup" breadcrumb="System / Bootstrap">
        <div className="max-w-md mx-auto my-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-6 sm:p-8">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Claim Administrator Account
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            No administrator exists yet. Create the initial platform administrator account below.
            This setup locks permanently once claimed.
          </p>
          <form onSubmit={handleClaimAdmin} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="admin-claim-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Full Name
              </label>
              <input
                id="admin-claim-name"
                type="text"
                required
                value={claimName}
                onChange={(e) => setClaimName(e.target.value)}
                placeholder="Platform Owner"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
            </div>
            <div>
              <label
                htmlFor="admin-claim-email"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Admin Email
              </label>
              <input
                id="admin-claim-email"
                type="email"
                required
                value={claimEmail}
                onChange={(e) => setClaimEmail(e.target.value)}
                placeholder="admin@yourdomain.com"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
            </div>
            <div>
              <label
                htmlFor="admin-claim-pw"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Administrator Password
              </label>
              <PasswordInput
                id="admin-claim-pw"
                required
                minLength={6}
                autoComplete="new-password"
                value={claimPassword}
                onChange={(e) => setClaimPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <PasswordPolicyFeedback password={claimPassword} />
            </div>
            <button
              type="submit"
              disabled={claiming}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60"
            >
              {claiming ? 'Claiming Admin...' : 'Initialize Admin Account'}
            </button>
          </form>
        </div>
      </DashboardLayout>
    );
  }

  // Protected access check
  if (!authLoading && user?.role !== 'admin') {
    return (
      <DashboardLayout title="Admin Console" breadcrumb="Restricted Area">
        <div className="max-w-md mx-auto my-10 rounded-xl border border-rose-500/30 bg-white dark:bg-[#121826] p-8 text-center">
          <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto mb-3" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Administrator access required
          </h2>
          <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
            This console is restricted to accounts with the administrator role.
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <Link
              to={user ? '/dashboard' : '/login'}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
            >
              {user ? 'Return to Dashboard' : 'Sign In as Admin'}
            </Link>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: BarChart3 },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'downloads', label: 'Downloads', icon: Globe },
    { id: 'ads', label: 'Advertisements', icon: Megaphone },
    { id: 'settings', label: 'Plans & Limits', icon: Settings2 },
  ];
  const { start: historyRangeStart, end: historyRangeEnd, totalPages: historyTotalPages } =
    getAdminHistoryRange(historyPage, historyLimit, historyTotal);
  const historyViewState = getAdminHistoryViewState({
    loading: historyLoading,
    error: historyError,
    total: historyTotal,
    records: historyList,
  });
  const firstVisibleHistoryPage = Math.max(
    1,
    Math.min(historyPage - 2, historyTotalPages - 4)
  );
  const lastVisibleHistoryPage = Math.min(historyTotalPages, firstVisibleHistoryPage + 4);
  const historyPageNumbers = Array.from(
    { length: lastVisibleHistoryPage - firstVisibleHistoryPage + 1 },
    (_value, index) => firstVisibleHistoryPage + index
  );

  return (
    <DashboardLayout title="Admin Console" breadcrumb="Administration / Platform Control">
      <div className="space-y-6">
        {/* Segmented Tab Bar */}
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-slate-800 w-fit">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {loading && !stats ? (
          <div className="py-16 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
          </div>
        ) : null}

        {/* OVERVIEW TAB */}
        {tab === 'overview' && stats && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Registered Users', value: stats.totalUsers, sub: `${stats.activeUsers} active` },
                { label: 'Anonymous Visitors', value: stats.totalAnonymousVisitors, sub: 'Tracked via signed cookie' },
                { label: 'Total Downloads', value: stats.totalDownloads, sub: `${stats.dailyDownloads} today` },
                { label: 'Failed / Active Jobs', value: `${stats.failedDownloads} / ${stats.activeJobs}`, sub: `DB: ${stats.databaseMode}` },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5"
                >
                  <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
                  <p className="mt-2 text-2xl font-bold font-mono text-slate-900 dark:text-white">
                    {kpi.value}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{kpi.sub}</p>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 text-xs text-slate-600 dark:text-slate-400 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <strong className="text-slate-900 dark:text-white block">Hosting Mode</strong>
                  <span className="font-mono">{stats.deploymentMode}</span>
                </div>
                <div>
                  <strong className="text-slate-900 dark:text-white block">Database</strong>
                  <span>
                    {stats.databaseMode === 'mongodb'
                      ? 'MongoDB Atlas (Mongoose)'
                      : 'Local store (.data/store.json)'}
                  </span>
                </div>
                <div>
                  <strong className="text-slate-900 dark:text-white block">Job Queue</strong>
                  <span className="font-mono">{stats.queueMode}</span>
                </div>
                <div>
                  <strong className="text-slate-900 dark:text-white block">Extraction Engine</strong>
                  <span>
                    {stats.engineMode === 'yt-dlp'
                      ? 'yt-dlp + FFmpeg'
                      : stats.engineMode === 'ffmpeg-preview'
                        ? 'FFmpeg preview (local)'
                        : 'Metadata-only (disabled on host)'}
                  </span>
                </div>
              </div>
              {capabilities?.runtimeTools && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <strong className="text-slate-900 dark:text-white">Runtime Toolchain</strong>
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <span>Platform: <span className="font-mono">{capabilities.runtimeTools.platform}</span></span>
                    <span>Node.js: <span className="font-mono">{capabilities.runtimeTools.nodeVersion}</span></span>
                    {([
                      ['yt-dlp', capabilities.runtimeTools.ytDlp],
                      ['FFmpeg', capabilities.runtimeTools.ffmpeg],
                      ['FFprobe', capabilities.runtimeTools.ffprobe],
                    ] as const).map(([name, tool]) => (
                      <span key={name}>
                        {name}: <span className="font-mono">{tool.available ? tool.version : 'unavailable'}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {capabilities && capabilities.limitations.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                  <strong className="text-slate-900 dark:text-white">Host Notes & Guardrails:</strong>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {capabilities.limitations.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}

        {/* USERS TAB */}
        {tab === 'users' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Filter users by name or email..."
                  aria-label="Filter users"
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2.5 pr-4 font-medium">User</th>
                    <th className="py-2.5 px-3 font-medium">Role</th>
                    <th className="py-2.5 px-3 font-medium">Plan</th>
                    <th className="py-2.5 px-3 font-medium text-right">Downloads</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 pl-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {usersList.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 pr-4">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{u.fullName}</p>
                        <p className="text-[11px] text-slate-500">{u.email}</p>
                      </td>
                      <td className="py-3 px-3">
                        <select
                          aria-label={`Role for ${u.email}`}
                          value={u.role}
                          disabled={u.id === user?.id}
                          onChange={(e) =>
                            handleUpdateUser(u.id, { role: e.target.value as 'user' | 'admin' })
                          }
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                        >
                          <option value="user">user</option>
                          <option value="admin">admin</option>
                        </select>
                      </td>
                      <td className="py-3 px-3">
                        <select
                          aria-label={`Plan for ${u.email}`}
                          value={u.planTier}
                          onChange={(e) =>
                            handleUpdateUser(u.id, {
                              planTier: e.target.value as 'free' | 'premium' | 'pro',
                            })
                          }
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                        >
                          <option value="free">free</option>
                          <option value="premium">premium</option>
                          <option value="pro">pro</option>
                        </select>
                      </td>
                      <td className="py-3 px-3 font-mono text-right">{u.totalDownloads}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-medium ${
                            u.status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <button
                          type="button"
                          disabled={u.id === user?.id}
                          onClick={() =>
                            handleUpdateUser(u.id, {
                              status: u.status === 'active' ? 'blocked' : 'active',
                            })
                          }
                          className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                        >
                          {u.status === 'active' ? 'Block' : 'Unblock'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* DOWNLOADS TAB */}
        {tab === 'downloads' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Download History
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {historyTotal} total record(s)
                </p>
              </div>
              <button
                type="button"
                disabled={historyTotal === 0 || historyLoading || historyActionBusy}
                onClick={() => setPendingHistoryAction({ kind: 'all' })}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear All History
              </button>
            </div>

            {historyError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/20 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
              >
                <span>{historyError}</span>
                <button
                  type="button"
                  onClick={() => void loadHistory(historyPage, historyLimit)}
                  disabled={historyLoading}
                  className="font-semibold underline disabled:opacity-50"
                >
                  Retry
                </button>
              </div>
            )}

            {historyWarning && (
              <p
                role="status"
                className="rounded-lg border border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
              >
                {historyWarning}
              </p>
            )}

            {historyLoading && historyList.length > 0 && (
              <p role="status" className="text-xs text-slate-500">
                Refreshing download history...
              </p>
            )}

            {historyViewState === 'loading' ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading download history...
              </div>
            ) : historyViewState === 'error' ? null : historyViewState === 'empty' ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No downloads logged yet.
              </p>
            ) : historyViewState === 'page-empty' ? (
              <p role="status" className="text-xs text-slate-500 py-8 text-center">
                No records were returned for this page, though the API reports history exists.
                Use pagination or retry to reload.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-4 font-medium">Title</th>
                        <th className="py-2 px-3 font-medium">Platform</th>
                        <th className="py-2 px-3 font-medium">Format</th>
                        <th className="py-2 px-3 font-medium text-right">Size</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                        <th className="py-2 pl-3 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {historyList.map((h) => (
                        <tr key={h.id}>
                          <td
                            title={h.title}
                            className="py-2.5 pr-4 font-medium max-w-xs"
                          >
                            <span className="block truncate">{h.title}</span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">{h.platform}</td>
                          <td className="py-2.5 px-3 font-mono uppercase whitespace-nowrap">
                            {h.format} · {h.quality}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right whitespace-nowrap">
                            {formatBytes(h.fileSizeBytes)}
                          </td>
                          <td className="py-2.5 px-3 capitalize">{h.status}</td>
                          <td className="py-2.5 pl-3 text-right">
                            <button
                              type="button"
                              disabled={historyActionBusy}
                              onClick={() =>
                                setPendingHistoryAction({ kind: 'record', record: h })
                              }
                              aria-label={`Delete history record: ${h.title}`}
                              className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-col gap-3 border-t border-slate-200 dark:border-slate-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Showing {historyRangeStart}–{historyRangeEnd} of {historyTotal}
                    </span>
                    <label className="flex items-center gap-2">
                      <span>Rows per page</span>
                      <select
                        aria-label="Rows per page"
                        value={historyLimit}
                        disabled={historyLoading}
                        onChange={(event) => {
                          setHistoryPage(1);
                          setHistoryLimit(Number(event.target.value));
                        }}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1 text-slate-700 dark:text-slate-200"
                      >
                        {[10, 25, 50, 100].map((limit) => (
                          <option key={limit} value={limit}>{limit}</option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <nav
                    aria-label="Download history pagination"
                    className="flex flex-wrap items-center justify-start gap-1 sm:justify-end"
                  >
                    <button
                      type="button"
                      disabled={historyPage <= 1 || historyLoading}
                      onClick={() => setHistoryPage((page) => Math.max(1, page - 1))}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs disabled:opacity-40"
                    >
                      Previous
                    </button>
                    {firstVisibleHistoryPage > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setHistoryPage(1)}
                          aria-label="Page 1"
                          className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs"
                        >
                          1
                        </button>
                        {firstVisibleHistoryPage > 2 && (
                          <span className="px-1 text-xs text-slate-400" aria-hidden="true">…</span>
                        )}
                      </>
                    )}
                    {historyPageNumbers.map((pageNumber) => (
                      <button
                        key={pageNumber}
                        type="button"
                        onClick={() => setHistoryPage(pageNumber)}
                        aria-label={`Page ${pageNumber}`}
                        aria-current={pageNumber === historyPage ? 'page' : undefined}
                        disabled={historyLoading}
                        className={`rounded border px-2.5 py-1.5 text-xs ${
                          pageNumber === historyPage
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-slate-300 dark:border-slate-700'
                        } disabled:opacity-50`}
                      >
                        {pageNumber}
                      </button>
                    ))}
                    {lastVisibleHistoryPage < historyTotalPages && (
                      <>
                        {lastVisibleHistoryPage < historyTotalPages - 1 && (
                          <span className="px-1 text-xs text-slate-400" aria-hidden="true">…</span>
                        )}
                        <button
                          type="button"
                          onClick={() => setHistoryPage(historyTotalPages)}
                          aria-label={`Page ${historyTotalPages}`}
                          className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs"
                        >
                          {historyTotalPages}
                        </button>
                      </>
                    )}
                    <span className="px-2 text-xs text-slate-500">
                      Page {historyPage} of {historyTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={historyPage >= historyTotalPages || historyLoading}
                      onClick={() =>
                        setHistoryPage((page) => Math.min(historyTotalPages, page + 1))
                      }
                      className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs disabled:opacity-40"
                    >
                      Next
                    </button>
                  </nav>
                </div>
              </>
            )}
            {historyViewState !== 'records' && historyViewState !== 'loading' && (
              <div className="flex flex-col gap-3 border-t border-slate-200 dark:border-slate-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Showing {historyRangeStart}–{historyRangeEnd} of {historyTotal}
                  </span>
                  <label className="flex items-center gap-2">
                    <span>Rows per page</span>
                    <select
                      aria-label="Rows per page"
                      value={historyLimit}
                      disabled={historyLoading}
                      onChange={(event) => {
                        setHistoryPage(1);
                        setHistoryLimit(Number(event.target.value));
                      }}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1 text-slate-700 dark:text-slate-200"
                    >
                      {[10, 25, 50, 100].map((limit) => (
                        <option key={limit} value={limit}>{limit}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <nav aria-label="Download history pagination" className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={historyPage <= 1 || historyLoading}
                    onClick={() => setHistoryPage((page) => Math.max(1, page - 1))}
                    className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="text-xs text-slate-500">
                    Page {historyPage} of {historyTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={historyPage >= historyTotalPages || historyLoading}
                    onClick={() =>
                      setHistoryPage((page) => Math.min(historyTotalPages, page + 1))
                    }
                    className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs disabled:opacity-40"
                  >
                    Next
                  </button>
                </nav>
              </div>
            )}
          </div>
        )}

        {/* ADVERTISEMENTS TAB */}
        {tab === 'ads' && settings && (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Advertisement delivery
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Effective provider mode:{' '}
                  <strong className="uppercase">{adConfiguration.mode}</strong>
                  {adConfiguration.invalidMode && ' - invalid VITE_AD_MODE; ads are disabled.'}
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                  <span>
                    <span className="block text-xs font-medium text-slate-900 dark:text-white">
                      Enable advertisements globally
                    </span>
                    <span className="mt-1 block text-[11px] text-slate-500">
                      Ad-free subscriptions remain excluded.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.adsEnabled}
                    onChange={(event) =>
                      void handleSaveSettings({ adsEnabled: event.target.checked })
                    }
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                </label>
                <label className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                  <span className="block text-xs font-medium text-slate-900 dark:text-white">
                    Provider mode
                  </span>
                  <select
                    value={settings.adModeOverride}
                    onChange={(event) =>
                      void handleSaveSettings({
                        adModeOverride: event.target.value as AdModeOverride,
                      })
                    }
                    className="mt-2 w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  >
                    <option value="environment">Use frontend environment</option>
                    <option value="disabled">Disabled</option>
                    <option value="test">Test placeholders</option>
                    <option value="adsense">Google AdSense</option>
                  </select>
                  <span className="mt-1.5 block text-[10px] leading-relaxed text-slate-500">
                    Real AdSense is only eligible when the frontend was built with
                    VITE_AD_MODE=adsense.
                  </span>
                </label>
                <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 p-4 md:col-span-2">
                  <span>
                    <span className="block text-xs font-medium text-slate-900 dark:text-white">
                      Enable Google AdSense Auto Ads
                    </span>
                    <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">
                      Uses the publisher ID only; slot IDs are not required. Auto Ads loads only on
                      Privacy and Terms pages. The script remains loaded during SPA navigation;
                      configure AdSense page exclusions for other routes. Manual units are
                      suppressed while enabled.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.adsenseAutoAdsEnabled}
                    onChange={(event) =>
                      void handleSaveSettings({
                        adsenseAutoAdsEnabled: event.target.checked,
                      })
                    }
                    aria-label="Enable Google AdSense Auto Ads"
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                </label>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Placement configuration
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Publisher and slot IDs are public frontend build settings. Missing IDs prevent
                  manual units from rendering. Auto Ads only needs the publisher ID.
                </p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Auto Ads is restricted to Privacy and Terms pages. Placement toggles control
                  those page permissions while Auto Ads is on; other toggles apply to manual units.
                </p>
              </div>
              <p className="rounded-lg bg-slate-50 dark:bg-[#0B0F17] p-3 text-xs font-mono text-slate-600 dark:text-slate-300 break-all">
                Publisher ID: {adConfiguration.publisherId || 'Missing VITE_ADSENSE_CLIENT_ID'}
                {adConfiguration.publisherId && !isValidPublisherId(adConfiguration.publisherId)
                  ? ' (invalid format)'
                  : ''}
              </p>
              <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F17] p-3 text-xs text-slate-600 dark:text-slate-300">
                <p>
                  Publisher configuration:{' '}
                  <strong>
                    {isValidPublisherId(adConfiguration.publisherId)
                      ? 'valid public publisher ID'
                      : 'missing or invalid; real ads cannot load'}
                  </strong>
                </p>
                <p className="mt-1">
                  AdSense script:{' '}
                  <strong>
                    {adSenseScriptStatus === 'not-requested'
                      ? 'not requested'
                      : adSenseScriptStatus}
                  </strong>
                </p>
                <p className="mt-1">
                  App policy scope: Auto Ads is initiated on Privacy and Terms only. No
                  post-download ad is shown; the download-completion flow stays ad-free.
                </p>
                <p className="mt-1">
                  Site approval and actual ad serving must be verified in Google AdSense; this
                  status only reports local script/configuration state.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {AD_SLOT_PLACEMENTS.map((placement: AdSlotPlacement) => {
                  const slotId = adConfiguration.slots[placement];
                  const configured =
                    isValidPublisherId(adConfiguration.publisherId) &&
                    isValidAdSlotId(slotId);
                  const autoAdsPage =
                    placement === 'privacy_bottom' || placement === 'terms_bottom';
                  const placementStatusClass = settings.adsenseAutoAdsEnabled
                    ? autoAdsPage
                      ? isValidPublisherId(adConfiguration.publisherId)
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                    : configured
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400';
                  return (
                    <article
                      key={placement}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-4"
                    >
                      <label className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                            {AD_PLACEMENT_DETAILS[placement].label}
                          </span>
                          <span className="mt-1 block text-[10px] leading-relaxed text-slate-500">
                            {AD_PLACEMENT_DETAILS[placement].dimensions}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          checked={settings.adPlacements[placement]}
                          onChange={(event) =>
                            void handleSaveSettings({
                              adPlacements: {
                                ...settings.adPlacements,
                                [placement]: event.target.checked,
                              },
                            })
                          }
                          aria-label={`Enable ${AD_PLACEMENT_DETAILS[placement].label}`}
                          className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                      </label>
                      {!settings.adsenseAutoAdsEnabled && (
                        <p className="mt-3 text-[10px] font-mono text-slate-500 break-all">
                          Slot ID: {slotId || `Missing ${AD_SLOT_ENV_KEYS[placement]}`}
                        </p>
                      )}
                      <p
                        className={`mt-2 text-[10px] font-medium ${placementStatusClass}`}
                      >
                        {settings.adsenseAutoAdsEnabled
                          ? autoAdsPage
                            ? `Auto Ads publisher ${isValidPublisherId(adConfiguration.publisherId) ? 'configured' : 'missing'}`
                            : 'Auto Ads excluded from this page'
                          : `Manual AdSense unit ${configured ? 'configured' : 'missing configuration'}`}
                      </p>
                    </article>
                  );
                })}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Test layout preview
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Preview cards are not clickable and do not send impression, click, or revenue
                  events.
                </p>
              </div>
              <TestAdPreview />
            </section>
          </div>
        )}

        {/* PLANS & SYSTEM SETTINGS TAB */}
        {tab === 'settings' && settings && (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Global Quotas & Quality Controls
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block font-medium mb-1">Anonymous Guest Download Limit</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={settings.anonymousDownloadLimit}
                    onChange={(e) =>
                      setSettings({ ...settings, anonymousDownloadLimit: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Free Account Daily Limit</label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={settings.freeUserDailyLimit}
                    onChange={(e) =>
                      setSettings({ ...settings, freeUserDailyLimit: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Max Concurrent Downloads</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={settings.maxConcurrentDownloads}
                    onChange={(e) =>
                      setSettings({ ...settings, maxConcurrentDownloads: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Max Guest Video Quality</label>
                  <select
                    value={settings.maxAllowedGuestQuality}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        maxAllowedGuestQuality: e.target.value as VideoQuality,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  >
                    {['360p', '480p', '720p', '1080p', '1440p', '2160p', 'best'].map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Max Free User Quality</label>
                  <select
                    value={settings.maxAllowedFreeQuality}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        maxAllowedFreeQuality: e.target.value as VideoQuality,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  >
                    {['360p', '480p', '720p', '1080p', '1440p', '2160p', 'best'].map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                AdSense publisher and slot IDs are read from the frontend build environment and
                configured in the Advertisements tab; they are not stored in the account database.
              </p>
              <button
                type="button"
                onClick={() => handleSaveSettings(settings)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                Save Global Settings
              </button>
            </section>

            {/* Subscription Plans Editor */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Subscription Plan Configuration
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {plans.map((plan) => (
                  <div
                    key={plan.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs"
                  >
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{plan.name}</p>
                    <div>
                      <label className="block text-slate-500 mb-1">Daily Limit</label>
                      <input
                        type="number"
                        value={plan.dailyDownloadLimit}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((p) =>
                              p.id === plan.id
                                ? { ...p, dailyDownloadLimit: Number(e.target.value) }
                                : p
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-1">Monthly Price (USD)</label>
                      <input
                        type="number"
                        value={plan.monthlyPriceUsd}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((p) =>
                              p.id === plan.id
                                ? { ...p, monthlyPriceUsd: Number(e.target.value) }
                                : p
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                      />
                    </div>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={plan.adFree}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((p) =>
                              p.id === plan.id ? { ...p, adFree: e.target.checked } : p
                            )
                          )
                        }
                      />
                      <span>Ad-free experience</span>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        handleSavePlan(plan.id, {
                          dailyDownloadLimit: plan.dailyDownloadLimit,
                          monthlyPriceUsd: plan.monthlyPriceUsd,
                          adFree: plan.adFree,
                        })
                      }
                      className="w-full py-2 font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                    >
                      Save {plan.name}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingHistoryAction)}
        title={
          pendingHistoryAction?.kind === 'all'
            ? 'Permanently clear all download history?'
            : 'Delete this history record?'
        }
        description={
          pendingHistoryAction?.kind === 'all'
            ? 'This permanently deletes every download history record. User accounts, download files, and other application data will not be deleted. This cannot be undone.'
            : `This permanently deletes "${pendingHistoryAction?.kind === 'record' ? pendingHistoryAction.record.title : ''}" from download history. This cannot be undone.`
        }
        confirmLabel={pendingHistoryAction?.kind === 'all' ? 'Clear All History' : 'Delete Record'}
        destructive
        busy={historyActionBusy}
        onConfirm={() => void handleHistoryAction()}
        onCancel={() => {
          if (!historyActionBusy) setPendingHistoryAction(null);
        }}
      />
    </DashboardLayout>
  );
}
