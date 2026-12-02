import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, setInMemoryAccessToken } from '../lib/api';
import type { AdvertisementDTO, PublicUser, QuotaSummary } from '../../shared/types';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

interface AppContextValue {
  user: PublicUser | null;
  quota: QuotaSummary | null;
  hasAdmin: boolean;
  googleOAuthConfigured: boolean;
  ads: AdvertisementDTO[];
  adsenseClientId: string;
  authLoading: boolean;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  refreshSession: () => Promise<void>;
  refreshAds: () => Promise<void>;
  logout: () => Promise<void>;
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  cookieConsentAccepted: boolean;
  cookieConsentRequired: boolean;
  acceptCookieConsent: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [quota, setQuota] = useState<QuotaSummary | null>(null);
  const [hasAdmin, setHasAdmin] = useState(true);
  const [googleOAuthConfigured, setGoogleOAuthConfigured] = useState(false);
  const [ads, setAds] = useState<AdvertisementDTO[]>([]);
  const [adsenseClientId, setAdsenseClientId] = useState('');
  const [authLoading, setAuthLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [cookieConsentRequired, setCookieConsentRequired] = useState(true);
  const [cookieConsentAccepted, setCookieConsentAccepted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('udp_cookie_consent') === 'accepted';
    } catch {
      return false;
    }
  });
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = window.localStorage.getItem('udp_theme');
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('udp_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      setTimeout(() => {
        dismissToast(id);
      }, 5000);
    },
    [dismissToast]
  );

  const refreshAds = useCallback(async () => {
    try {
      const data = await apiRequest<{
        ads: AdvertisementDTO[];
        adsenseClientId: string;
      }>('/api/ads/active');
      setAds(data.ads || []);
      setAdsenseClientId(data.adsenseClientId || '');
    } catch {
      // non-fatal
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const data = await apiRequest<{
        authenticated: boolean;
        user: PublicUser | null;
        quota: QuotaSummary;
        hasAdmin: boolean;
        googleOAuthConfigured: boolean;
        cookieConsentRequired: boolean;
      }>('/api/auth/me');
      setUser(data.user);
      setQuota(data.quota);
      setHasAdmin(data.hasAdmin);
      setGoogleOAuthConfigured(data.googleOAuthConfigured);
      setCookieConsentRequired(data.cookieConsentRequired);
    } catch {
      // ignore
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession().then(() => refreshAds());
  }, [refreshSession, refreshAds]);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setInMemoryAccessToken(null);
    setUser(null);
    await refreshSession();
    await refreshAds();
    pushToast({ type: 'info', title: 'Signed out' });
  }, [pushToast, refreshAds, refreshSession]);

  const acceptCookieConsent = useCallback(() => {
    setCookieConsentAccepted(true);
    try {
      window.localStorage.setItem('udp_cookie_consent', 'accepted');
    } catch {
      // ignore
    }
  }, []);

  return (
    <AppContext.Provider
      value={{
        user,
        quota,
        hasAdmin,
        googleOAuthConfigured,
        ads,
        adsenseClientId,
        authLoading,
        theme,
        toggleTheme,
        refreshSession,
        refreshAds,
        logout,
        toasts,
        pushToast,
        dismissToast,
        authModalOpen,
        setAuthModalOpen,
        cookieConsentAccepted,
        cookieConsentRequired,
        acceptCookieConsent,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
