import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DashboardLayout } from '../components/LayoutShell';
import { PasswordInput, PasswordPolicyFeedback } from '../components/PasswordInput';
import { useApp } from '../context/AppContext';
import { apiRequest, setInMemoryAccessToken } from '../lib/api';

export function SettingsPage() {
  const { user, authLoading, refreshSession, pushToast } = useApp();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (user) setFullName(user.fullName);
  }, [user]);

  if (!authLoading && !user) {
    return (
      <DashboardLayout title="Profile Settings" breadcrumb="Workspace / Settings">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-8 text-center max-w-md mx-auto my-8">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Sign in to manage your profile and security settings.
          </p>
          <Link
            to="/login"
            className="mt-4 inline-block px-5 py-2.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
          >
            Sign In
          </Link>
        </div>
      </DashboardLayout>
    );
  }

  async function handleProfileSave(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiRequest('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName }),
      });
      await refreshSession();
      pushToast({ type: 'success', title: 'Profile updated' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', message: (err as Error).message });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setSavingPassword(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      pushToast({
        type: 'success',
        title: 'Password changed',
        message: 'Other active devices have been signed out.',
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Password change failed', message: (err as Error).message });
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleLogoutAll() {
    try {
      await apiRequest('/api/auth/logout-all', { method: 'POST' });
      setInMemoryAccessToken(null);
      await refreshSession();
      pushToast({ type: 'info', title: 'Signed out from all devices' });
      navigate('/login');
    } catch (err) {
      pushToast({ type: 'error', title: 'Action failed', message: (err as Error).message });
    }
  }

  async function handleResendVerify() {
    try {
      const res = await apiRequest<{ verifyPreviewUrl?: string }>('/api/auth/resend-verification', {
        method: 'POST',
      });
      if (res.verifyPreviewUrl) {
        navigate(res.verifyPreviewUrl);
      } else {
        pushToast({ type: 'success', title: 'Verification email issued' });
      }
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', message: (err as Error).message });
    }
  }

  async function handleDeleteAccount() {
    setDeleting(true);
    try {
      await apiRequest('/api/auth/account', { method: 'DELETE' });
      setInMemoryAccessToken(null);
      await refreshSession();
      pushToast({ type: 'info', title: 'Account deleted' });
      navigate('/');
    } catch (err) {
      pushToast({ type: 'error', title: 'Delete failed', message: (err as Error).message });
    } finally {
      setDeleting(false);
      setDeleteDialogOpen(false);
    }
  }

  return (
    <DashboardLayout title="Profile Settings" breadcrumb="Workspace / Settings">
      <div className="max-w-2xl space-y-6">
        {/* Profile Form */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Profile Information
          </h2>
          <form onSubmit={handleProfileSave} className="mt-4 space-y-4">
            <div>
              <label
                htmlFor="settings-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Full Name
              </label>
              <input
                id="settings-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Email: <strong className="text-slate-800 dark:text-slate-200">{user?.email}</strong>{' '}
                ({user?.emailVerified ? 'Verified' : 'Unverified'})
              </div>
              {user && !user.emailVerified && (
                <button
                  type="button"
                  onClick={handleResendVerify}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Verify Email
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60"
            >
              {savingProfile ? 'Saving...' : 'Save Changes'}
            </button>
          </form>
        </section>

        {/* Change Password */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Change Password
          </h2>
          <form onSubmit={handlePasswordChange} className="mt-4 space-y-4">
            <div>
              <label
                htmlFor="settings-cur-pw"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Current Password
              </label>
              <PasswordInput
                id="settings-cur-pw"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="settings-new-pw"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  New Password
                </label>
                <PasswordInput
                  id="settings-new-pw"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
                <PasswordPolicyFeedback password={newPassword} />
              </div>
              <div>
                <label
                  htmlFor="settings-conf-pw"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Confirm New Password
                </label>
                <PasswordInput
                  id="settings-conf-pw"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
                {confirmPassword && confirmPassword !== newPassword && (
                  <p role="alert" className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                    Passwords do not match.
                  </p>
                )}
              </div>
            </div>
            <button
              type="submit"
              disabled={savingPassword}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-60"
            >
              {savingPassword ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </section>

        {/* Session & Danger Zone */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Sessions & Account Removal
          </h2>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Sign out from all devices
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Revokes all active refresh tokens across browsers and devices.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogoutAll}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Logout All Devices
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-rose-600 dark:text-rose-400">
                Delete account permanently
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Removes your profile, active sessions, and download history.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDeleteDialogOpen(true)}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-700 text-white whitespace-nowrap"
            >
              Delete Account
            </button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={deleteDialogOpen}
        title="Delete your account?"
        description="This permanently erases your profile, subscription state, and download history. This cannot be undone."
        confirmLabel="Delete Account"
        destructive
        busy={deleting}
        onConfirm={handleDeleteAccount}
        onCancel={() => setDeleteDialogOpen(false)}
      />
    </DashboardLayout>
  );
}
