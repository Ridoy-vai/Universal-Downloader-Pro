import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Globe,
  Loader2,
  Megaphone,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DashboardLayout } from '../components/LayoutShell';
import { PasswordInput, PasswordPolicyFeedback } from '../components/PasswordInput';
import { useApp } from '../context/AppContext';
import { apiRequest, setInMemoryAccessToken } from '../lib/api';
import { formatBytes } from '../../shared/downloaderLogic';
import type {
  AdPlacement,
  AdType,
  AdminOverviewStats,
  AdvertisementDTO,
  DownloadHistoryDTO,
  HostingCapabilitiesInfo,
  PlanDTO,
  PublicUser,
  SystemSettingsDTO,
  VideoQuality,
} from '../../shared/types';

type AdminTab = 'overview' | 'users' | 'downloads' | 'ads' | 'settings';

const PLACEMENT_LABELS: Record<AdPlacement, string> = {
  header: 'Header Strip',
  homepage_banner: 'Homepage Banner',
  between_sections: 'Between Content Sections',
  sidebar: 'Desktop Sidebar',
  footer: 'Footer Banner',
  user_dashboard: 'User Dashboard',
};

export function AdminPage() {
  const { user, hasAdmin, authLoading, refreshSession, refreshAds, pushToast } = useApp();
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
  const [ads, setAds] = useState<AdvertisementDTO[]>([]);
  const [usersList, setUsersList] = useState<PublicUser[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [historyList, setHistoryList] = useState<DownloadHistoryDTO[]>([]);
  const [loading, setLoading] = useState(true);

  // Ad Form state
  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [adTitle, setAdTitle] = useState('');
  const [adDesc, setAdDesc] = useState('');
  const [adPlacement, setAdPlacement] = useState<AdPlacement>('homepage_banner');
  const [adType, setAdType] = useState<AdType>('text');
  const [adImageUrl, setAdImageUrl] = useState('');
  const [adTargetUrl, setAdTargetUrl] = useState('https://example.com');
  const [adCta, setAdCta] = useState('Learn more');
  const [adDimensions, setAdDimensions] = useState('728x90');
  const [adSlotId, setAdSlotId] = useState('');
  const [adStart, setAdStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [adEnd, setAdEnd] = useState(() =>
    new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [adEnabled, setAdEnabled] = useState(true);
  const [savingAd, setSavingAd] = useState(false);
  const [deleteAdId, setDeleteAdId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    if (user?.role !== 'admin') {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [ov, usr, hist] = await Promise.all([
        apiRequest<{
          stats: AdminOverviewStats;
          capabilities?: HostingCapabilitiesInfo;
          settings: SystemSettingsDTO;
          plans: PlanDTO[];
          ads: AdvertisementDTO[];
        }>('/api/admin/overview'),
        apiRequest<{ users: PublicUser[] }>(
          `/api/admin/users?search=${encodeURIComponent(userSearch)}`
        ),
        apiRequest<{ items: DownloadHistoryDTO[] }>('/api/admin/history?limit=25'),
      ]);
      setStats(ov.stats);
      setCapabilities(ov.capabilities || null);
      setSettings(ov.settings);
      setPlans(ov.plans);
      setAds(ov.ads);
      setUsersList(usr.users || []);
      setHistoryList(hist.items || []);
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed to load admin data', message: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, [pushToast, user?.role, userSearch]);

  useEffect(() => {
    if (!authLoading) {
      loadOverview();
    }
  }, [authLoading, loadOverview]);

  async function handleClaimAdmin(e: React.FormEvent) {
    e.preventDefault();
    setClaiming(true);
    try {
      const res = await apiRequest<{ accessToken: string }>('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: JSON.stringify({
          fullName: claimName,
          email: claimEmail,
          password: claimPassword,
        }),
      });
      setInMemoryAccessToken(res.accessToken);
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

  function resetAdForm() {
    setEditingAdId(null);
    setAdTitle('');
    setAdDesc('');
    setAdPlacement('homepage_banner');
    setAdType('text');
    setAdImageUrl('');
    setAdTargetUrl('https://example.com');
    setAdCta('Learn more');
    setAdDimensions('728x90');
    setAdSlotId('');
    setAdEnabled(true);
  }

  function startEditAd(ad: AdvertisementDTO) {
    setEditingAdId(ad.id);
    setAdTitle(ad.title);
    setAdDesc(ad.description);
    setAdPlacement(ad.placement);
    setAdType(ad.type);
    setAdImageUrl(ad.imageUrl || '');
    setAdTargetUrl(ad.targetUrl || '');
    setAdCta(ad.ctaText || 'Learn more');
    setAdDimensions(ad.dimensions);
    setAdSlotId(ad.adsenseSlotId || '');
    setAdStart(ad.startDate.slice(0, 10));
    setAdEnd(ad.endDate.slice(0, 10));
    setAdEnabled(ad.enabled);
  }

  async function handleSubmitAd(e: React.FormEvent) {
    e.preventDefault();
    setSavingAd(true);
    const payload = {
      title: adTitle,
      description: adDesc,
      placement: adPlacement,
      type: adType,
      imageUrl: adImageUrl,
      targetUrl: adTargetUrl,
      ctaText: adCta,
      dimensions: adDimensions,
      adsenseSlotId: adSlotId,
      startDate: new Date(adStart).toISOString(),
      endDate: new Date(`${adEnd}T23:59:59.000Z`).toISOString(),
      enabled: adEnabled,
    };

    try {
      if (editingAdId) {
        const res = await apiRequest<{ ad: AdvertisementDTO }>(`/api/admin/ads/${editingAdId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setAds((prev) => prev.map((a) => (a.id === editingAdId ? res.ad : a)));
        pushToast({ type: 'success', title: 'Advertisement updated' });
      } else {
        const res = await apiRequest<{ ad: AdvertisementDTO }>('/api/admin/ads', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setAds((prev) => [res.ad, ...prev]);
        pushToast({ type: 'success', title: 'Advertisement created' });
      }
      resetAdForm();
      await refreshAds();
    } catch (err) {
      pushToast({ type: 'error', title: 'Ad save failed', message: (err as Error).message });
    } finally {
      setSavingAd(false);
    }
  }

  async function handleDeleteAd() {
    if (!deleteAdId) return;
    try {
      await apiRequest(`/api/admin/ads/${deleteAdId}`, { method: 'DELETE' });
      setAds((prev) => prev.filter((a) => a.id !== deleteAdId));
      await refreshAds();
      pushToast({ type: 'info', title: 'Advertisement deleted' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Delete failed', message: (err as Error).message });
    } finally {
      setDeleteAdId(null);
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
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
              Recent Platform Downloads
            </h2>
            {historyList.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No downloads logged yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-4 font-medium">Title</th>
                      <th className="py-2 px-3 font-medium">Platform</th>
                      <th className="py-2 px-3 font-medium">Format</th>
                      <th className="py-2 px-3 font-medium text-right">Size</th>
                      <th className="py-2 pl-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {historyList.map((h) => (
                      <tr key={h.id}>
                        <td
                          title={h.title}
                          className="py-2.5 pr-4 font-medium truncate max-w-xs"
                        >
                          {h.title}
                        </td>
                        <td className="py-2.5 px-3">{h.platform}</td>
                        <td className="py-2.5 px-3 font-mono uppercase">
                          {h.format} · {h.quality}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-right">
                          {formatBytes(h.fileSizeBytes)}
                        </td>
                        <td className="py-2.5 pl-3 capitalize">{h.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ADVERTISEMENTS TAB */}
        {tab === 'ads' && settings && (
          <div className="space-y-6">
            {/* Placement Toggles */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Ad Placement Zones
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {(Object.keys(PLACEMENT_LABELS) as AdPlacement[]).map((key) => {
                  const enabled = settings.adPlacements[key];
                  return (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer"
                    >
                      <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        {PLACEMENT_LABELS[key]}
                      </span>
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) =>
                          handleSaveSettings({
                            adPlacements: {
                              ...settings.adPlacements,
                              [key]: e.target.checked,
                            },
                          })
                        }
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                    </label>
                  );
                })}
              </div>
            </section>

            {/* Create / Edit Ad Form */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {editingAdId ? 'Edit Advertisement' : 'Add Custom Advertisement'}
                </h2>
                {editingAdId && (
                  <button
                    type="button"
                    onClick={resetAdForm}
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <form onSubmit={handleSubmitAd} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Ad Title</label>
                  <input
                    type="text"
                    required
                    value={adTitle}
                    onChange={(e) => setAdTitle(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Placement</label>
                  <select
                    value={adPlacement}
                    onChange={(e) => setAdPlacement(e.target.value as AdPlacement)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  >
                    {(Object.keys(PLACEMENT_LABELS) as AdPlacement[]).map((k) => (
                      <option key={k} value={k}>
                        {PLACEMENT_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Type</label>
                  <select
                    value={adType}
                    onChange={(e) => setAdType(e.target.value as AdType)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  >
                    <option value="text">Text Sponsor</option>
                    <option value="image">Image Banner</option>
                    <option value="adsense">Google AdSense Unit</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">Description</label>
                  <input
                    type="text"
                    value={adDesc}
                    onChange={(e) => setAdDesc(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Dimensions</label>
                  <input
                    type="text"
                    value={adDimensions}
                    onChange={(e) => setAdDimensions(e.target.value)}
                    placeholder="728x90 or 300x250"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                {adType === 'image' && (
                  <div>
                    <label className="block text-xs font-medium mb-1">Image URL</label>
                    <input
                      type="text"
                      value={adImageUrl}
                      onChange={(e) => setAdImageUrl(e.target.value)}
                      placeholder="/src/assets/images/..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                    />
                  </div>
                )}
                {adType === 'adsense' && (
                  <div>
                    <label className="block text-xs font-medium mb-1">AdSense Slot ID</label>
                    <input
                      type="text"
                      value={adSlotId}
                      onChange={(e) => setAdSlotId(e.target.value)}
                      placeholder="1234567890"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium mb-1">External Target URL</label>
                  <input
                    type="url"
                    value={adTargetUrl}
                    onChange={(e) => setAdTargetUrl(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Start Date</label>
                  <input
                    type="date"
                    value={adStart}
                    onChange={(e) => setAdStart(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">End Date</label>
                  <input
                    type="date"
                    value={adEnd}
                    onChange={(e) => setAdEnd(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
                <div className="flex items-end gap-3">
                  <label className="flex items-center gap-2 text-xs pb-2">
                    <input
                      type="checkbox"
                      checked={adEnabled}
                      onChange={(e) => setAdEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>Active</span>
                  </label>
                  <button
                    type="submit"
                    disabled={savingAd}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{editingAdId ? 'Save Ad' : 'Create Ad'}</span>
                  </button>
                </div>
              </form>
            </section>

            {/* Ad Analytics & Inventory Table */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 overflow-x-auto">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
                Advertisement Inventory & Analytics
              </h2>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-4 font-medium">Campaign</th>
                    <th className="py-2 px-3 font-medium">Placement</th>
                    <th className="py-2 px-3 font-medium">Type</th>
                    <th className="py-2 px-3 font-medium text-right">Impressions</th>
                    <th className="py-2 px-3 font-medium text-right">Clicks</th>
                    <th className="py-2 px-3 font-medium text-right">CTR</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 pl-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {ads.map((ad) => {
                    const ctr =
                      ad.impressions > 0
                        ? `${((ad.clicks / ad.impressions) * 100).toFixed(1)}%`
                        : '0.0%';
                    return (
                      <tr key={ad.id}>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-slate-900 dark:text-slate-100">{ad.title}</p>
                          <p className="text-[11px] font-mono text-slate-500">{ad.dimensions}</p>
                        </td>
                        <td className="py-3 px-3">{PLACEMENT_LABELS[ad.placement]}</td>
                        <td className="py-3 px-3 uppercase font-mono">{ad.type}</td>
                        <td className="py-3 px-3 font-mono text-right">{ad.impressions}</td>
                        <td className="py-3 px-3 font-mono text-right">{ad.clicks}</td>
                        <td className="py-3 px-3 font-mono text-right">{ctr}</td>
                        <td className="py-3 px-3">
                          <span
                            className={
                              ad.enabled
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : 'text-slate-500'
                            }
                          >
                            {ad.enabled ? 'Enabled' : 'Paused'}
                          </span>
                        </td>
                        <td className="py-3 pl-3 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => startEditAd(ad)}
                            className="text-indigo-600 dark:text-indigo-400 hover:underline"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteAdId(ad.id)}
                            aria-label={`Delete ${ad.title}`}
                            className="text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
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
                <div>
                  <label className="block font-medium mb-1">Google AdSense Publisher ID</label>
                  <input
                    type="text"
                    value={settings.adsenseClientId}
                    onChange={(e) => setSettings({ ...settings, adsenseClientId: e.target.value })}
                    placeholder="ca-pub-xxxxxxxxxxxxxxxx"
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                </div>
              </div>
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
        open={Boolean(deleteAdId)}
        title="Delete advertisement?"
        description="This removes the ad slot and stops serving it across the site."
        confirmLabel="Delete Ad"
        destructive
        onConfirm={handleDeleteAd}
        onCancel={() => setDeleteAdId(null)}
      />
    </DashboardLayout>
  );
}
