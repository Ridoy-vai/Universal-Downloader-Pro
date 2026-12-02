import { useEffect, useState } from 'react';
import { Check, Moon, ShieldCheck, Sun, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { DownloaderWorkspace } from '../components/DownloaderWorkspace';
import { PublicLayout } from '../components/LayoutShell';
import { useApp } from '../context/AppContext';
import { apiRequest } from '../lib/api';
import type { PlanDTO } from '../../shared/types';

const PLATFORM_CARDS = [
  { name: 'YouTube', detail: 'Videos, Shorts, and public playlists up to 4K MP4 or 320kbps MP3' },
  { name: 'Vimeo', detail: 'Public showcases, creative reels, and HD source streams' },
  { name: 'TikTok', detail: 'Public short-form clips and audio extraction' },
  { name: 'Instagram', detail: 'Public Reels and video posts without DRM' },
  { name: 'Facebook', detail: 'Public Watch videos and shared clips' },
  { name: 'Twitter / X', detail: 'Embedded public post videos and media threads' },
  { name: 'Reddit', detail: 'v.redd.it video streams with merged audio tracks' },
  { name: 'Dailymotion', detail: 'Public channels, news clips, and multi-quality MP4' },
];

export function HomePage() {
  const { theme, toggleTheme, user } = useApp();
  const [plans, setPlans] = useState<PlanDTO[]>([]);

  useEffect(() => {
    apiRequest<{ plans: PlanDTO[] }>('/api/plans')
      .then((d) => setPlans(d.plans || []))
      .catch(() => {});
  }, []);

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-10">
        {/* Hero Header + Theme Utility Bar */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
              Media Extraction SaaS · Public non-DRM sources
            </p>
            <h1 className="mt-2 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
              Download public video and audio in original quality
            </h1>
            <p className="mt-3 text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Inspect available source streams, choose MP4 resolution or extract studio MP3 audio,
              and track real-time extraction progress. Start immediately with 3 free guest
              downloads.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{theme === 'dark' ? 'Light Theme' : 'Dark Theme'}</span>
            </button>
            {!user && (
              <Link
                to="/register"
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                Create Free Account
              </Link>
            )}
          </div>
        </section>

        {/* Main Workspace + Desktop Sidebar Rail (non-overlapping ads) */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
          <DownloaderWorkspace />

          <div className="space-y-6">
            <AdSlot placement="sidebar" />

            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Built-in Safeguards
              </h2>
              <div className="space-y-3 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <p>
                    <strong className="text-slate-900 dark:text-slate-200">
                      Public Content Only:
                    </strong>{' '}
                    Respects DRM, paywalls, and private-network protections.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <Zap className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                  <p>
                    <strong className="text-slate-900 dark:text-slate-200">
                      Accurate Formats:
                    </strong>{' '}
                    Displays only resolutions and bitrates available from the source.
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* Homepage Banner Ad */}
        <AdSlot placement="homepage_banner" />

        {/* Supported Platforms */}
        <section aria-labelledby="platforms-heading" className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2
                id="platforms-heading"
                className="text-xl font-bold text-slate-900 dark:text-white"
              >
                Supported Public Platforms
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Automatic URL detection across major video and audio hosts
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {PLATFORM_CARDS.map((p) => (
              <div
                key={p.name}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-4"
              >
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {p.name}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {p.detail}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Between Sections Ad */}
        <AdSlot placement="between_sections" />

        {/* Pricing Plans Preview */}
        {plans.length > 0 && (
          <section aria-labelledby="plans-heading" className="space-y-5 pb-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2
                  id="plans-heading"
                  className="text-xl font-bold text-slate-900 dark:text-white"
                >
                  Plans & Daily Allowances
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  Start with 3 guest downloads, register free for daily limits, or scale up with
                  Premium and Pro
                </p>
              </div>
              <Link
                to="/subscription"
                className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
              >
                Compare all plan limits
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {plans.map((plan) => (
                <div
                  key={plan.id}
                  className={`rounded-xl border p-6 flex flex-col justify-between bg-white dark:bg-[#121826] ${
                    plan.tier === 'premium'
                      ? 'border-indigo-500/70'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        {plan.name}
                      </h3>
                      <span className="text-2xl font-bold font-mono text-slate-900 dark:text-white">
                        ${plan.monthlyPriceUsd}
                        <span className="text-xs font-normal text-slate-500">/mo</span>
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                      {plan.tagline}
                    </p>
                    <ul className="mt-5 space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Link
                    to={plan.tier === 'free' ? (user ? '/dashboard' : '/register') : '/subscription'}
                    className={`mt-6 block text-center py-2.5 px-4 text-xs font-semibold rounded-lg transition-colors ${
                      plan.tier === 'premium'
                        ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                        : 'border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {plan.tier === 'free'
                      ? user
                        ? 'Go to Dashboard'
                        : 'Get Started Free'
                      : `View ${plan.name}`}
                  </Link>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </PublicLayout>
  );
}
