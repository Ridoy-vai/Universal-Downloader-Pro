import React, { useState } from 'react';
import {
  CreditCard,
  Download,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { AdSlot } from './AdSlot';
import { publicFooterAdPlacement } from '../lib/ads/config';

function CookieConsentBar() {
  const { cookieConsentRequired, cookieConsentAccepted, acceptCookieConsent } = useApp();
  if (!cookieConsentRequired || cookieConsentAccepted) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-md z-40 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-4 shadow-xl">
      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        We use strictly necessary HTTP-only cookies to enforce anonymous download quotas and keep
        your session secure. If production ads are enabled, third-party advertising cookies may also
        be used.{' '}
        <Link to="/privacy" className="underline text-indigo-600 dark:text-indigo-400">
          Privacy Policy
        </Link>
      </p>
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={acceptCookieConsent}
          className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors whitespace-nowrap shrink-0"
        >
          Accept & Continue
        </button>
      </div>
    </div>
  );
}

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const { user, theme, toggleTheme } = useApp();
  const location = useLocation();
  const footerAdPlacement = publicFooterAdPlacement(location.pathname);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-[#0B0F17]/95 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <Link
            to="/"
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            Universal Downloader Pro
          </Link>

          {/* Zone 2: Concise Single-Line Nav Links */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <Link
              to="/"
              className="hover:text-slate-950 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Downloader
            </Link>
            <Link
              to="/subscription"
              className="hover:text-slate-950 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </Link>
            <Link
              to="/dashboard"
              className="hover:text-slate-950 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Dashboard
            </Link>
            {user?.role === 'admin' ? (
              <Link
                to="/admin"
                className="hover:text-slate-950 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Admin
              </Link>
            ) : (
              <Link
                to="/contact"
                className="hover:text-slate-950 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Contact
              </Link>
            )}
          </nav>

          {/* Zone 3: 1 Primary CTA (plus mobile menu button on small screens) */}
          <div className="flex items-center gap-3 shrink-0">
            <Link
              to={user ? '/dashboard' : '/login'}
              className="hidden md:inline-flex items-center justify-center px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors whitespace-nowrap shrink-0"
            >
              {user ? 'Open Dashboard' : 'Sign In'}
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 dark:border-slate-800 px-4 py-3 space-y-2 bg-white dark:bg-[#0E1420]">
            <Link to="/" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-medium">
              Downloader
            </Link>
            <Link to="/subscription" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-medium">
              Pricing
            </Link>
            <Link to="/dashboard" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-medium">
              Dashboard
            </Link>
            {user?.role === 'admin' && (
              <Link to="/admin" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-medium">
                Admin Console
              </Link>
            )}
            <Link to="/contact" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-medium">
              Contact
            </Link>
            <Link
              to={user ? '/dashboard' : '/login'}
              onClick={() => setMobileMenuOpen(false)}
              className="block w-full text-center py-2.5 text-sm font-semibold rounded-lg bg-indigo-600 text-white"
            >
              {user ? 'Open Dashboard' : 'Sign In'}
            </Link>
          </div>
        )}
      </header>

      <main className="min-w-0 flex-1">{children}</main>

      {footerAdPlacement && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-8 sm:py-10">
          <AdSlot placement={footerAdPlacement} />
        </div>
      )}

      <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            © {new Date().getFullYear()} Universal Downloader Pro · Public non-DRM media only
          </div>
          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600 dark:text-slate-400">
            <Link to="/privacy" className="hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
              Privacy Policy
            </Link>
            <Link to="/terms" className="hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
              Terms of Service
            </Link>
            <Link to="/contact" className="hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
              Contact Us
            </Link>
            <Link to="/admin" className="hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
              Admin
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
        </div>
      </footer>

      <CookieConsentBar />
    </div>
  );
}

export function DashboardLayout({
  title,
  breadcrumb,
  children,
}: {
  title: string;
  breadcrumb: string;
  children: React.ReactNode;
}) {
  const { user, theme, toggleTheme, logout } = useApp();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();

  const navItems = [
    { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
    { to: '/', label: 'Downloader', icon: Download },
    { to: '/history', label: 'Download History', icon: History },
    { to: '/subscription', label: 'Subscription', icon: CreditCard },
    { to: '/settings', label: 'Profile Settings', icon: Settings },
  ];

  if (user?.role === 'admin' || location.pathname.startsWith('/admin')) {
    navItems.push({ to: '/admin', label: 'Admin Console', icon: ShieldCheck });
  }

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-4">
      <div>
        <Link
          to="/"
          className="block px-3 py-2 text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap"
        >
          Universal Downloader Pro
        </Link>

        <nav aria-label="Dashboard Navigation" className="mt-6 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/' || item.to === '/dashboard' || item.to === '/admin'}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
        {user && (
          <div className="px-3 py-2">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {user.fullName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {user.planTier.toUpperCase()} · {user.role}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={toggleTheme}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          <span>{theme === 'dark' ? 'Light Theme' : 'Dark Theme'}</span>
        </button>
        {user && (
          <button
            type="button"
            onClick={logout}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420]">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative w-64 max-w-full bg-white dark:bg-[#0E1420] border-r border-slate-200 dark:border-slate-800 z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420] px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open sidebar navigation"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{breadcrumb}</p>
              <h1 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate">
                {title}
              </h1>
            </div>
          </div>

          <Link
            to="/"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors whitespace-nowrap shrink-0"
          >
            New Download
          </Link>
        </header>

        <main className="min-w-0 flex-1 p-4 sm:p-8 max-w-6xl w-full mx-auto">{children}</main>
      </div>

      <CookieConsentBar />
    </div>
  );
}
