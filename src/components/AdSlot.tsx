import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest } from '../lib/api';
import type { AdPlacement, AdvertisementDTO } from '../../shared/types';

interface AdSlotProps {
  placement: AdPlacement;
  className?: string;
}

function safeHref(url: string | undefined): string {
  if (!url) return '#';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // ignore
  }
  return '#';
}

export function AdSlot({ placement, className = '' }: AdSlotProps) {
  const { ads, adsenseClientId, quota, cookieConsentAccepted, cookieConsentRequired } = useApp();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const trackedRef = useRef<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const ad: AdvertisementDTO | undefined = ads.find((a) => a.placement === placement);

  useEffect(() => {
    if (!ad) return;
    if (cookieConsentRequired && !cookieConsentAccepted) return;
    if (trackedRef.current === ad.id) return;

    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          trackedRef.current = ad.id;
          apiRequest(`/api/ads/${ad.id}/impression`, { method: 'POST' }).catch(() => {});
          observer.disconnect();
        }
      },
      { threshold: 0.4 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ad, cookieConsentAccepted, cookieConsentRequired]);

  if (quota?.adFree || !ad) {
    return null;
  }

  const handleAdClick = () => {
    if (!cookieConsentRequired || cookieConsentAccepted) {
      apiRequest(`/api/ads/${ad.id}/click`, { method: 'POST' }).catch(() => {});
    }
  };

  if (ad.type === 'adsense') {
    return (
      <aside
        ref={containerRef}
        aria-label="Advertisement"
        className={`rounded-xl border border-slate-200 dark:border-slate-800/90 bg-slate-100/70 dark:bg-[#121826] p-3 ${className}`}
      >
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-2">
          <span>Advertisement</span>
          <span className="font-mono">{ad.dimensions}</span>
        </div>
        <div className="min-h-[84px] flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-700/80 px-4 py-3 text-center">
          {adsenseClientId && ad.adsenseSlotId ? (
            <ins
              className="adsbygoogle block w-full"
              data-ad-client={adsenseClientId}
              data-ad-slot={ad.adsenseSlotId}
              data-ad-format="auto"
              data-full-width-responsive="true"
            />
          ) : (
            <div className="space-y-1">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {ad.title}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Google AdSense slot ready ({ad.adsenseSlotId || 'Configure VITE_ADSENSE_CLIENT_ID'})
              </p>
            </div>
          )}
        </div>
      </aside>
    );
  }

  if (placement === 'header') {
    return (
      <aside
        ref={containerRef}
        aria-label="Advertisement"
        className={`border-b border-slate-200 dark:border-slate-800/80 bg-slate-100/80 dark:bg-[#0E1420] ${className}`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
              Advertisement
            </span>
            <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
              ·
            </span>
            <p className="text-xs text-slate-700 dark:text-slate-300 truncate">
              <strong className="font-semibold text-slate-900 dark:text-slate-100">{ad.title}</strong>
              {ad.description ? ` — ${ad.description}` : ''}
            </p>
          </div>
          {ad.targetUrl && (
            <a
              href={safeHref(ad.targetUrl)}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={handleAdClick}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0"
            >
              <span>{ad.ctaText || 'Learn more'}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </aside>
    );
  }

  if (placement === 'sidebar') {
    return (
      <aside
        ref={containerRef}
        aria-label="Advertisement"
        className={`rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#121826] p-4 ${className}`}
      >
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-3">
          <span>Advertisement</span>
          <span className="font-mono">{ad.dimensions}</span>
        </div>
        {ad.type === 'image' && ad.imageUrl && !imgFailed && (
          <a
            href={safeHref(ad.targetUrl)}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={handleAdClick}
            className="block overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 mb-3"
          >
            <img
              src={ad.imageUrl}
              alt={ad.title}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full aspect-square object-cover"
            />
          </a>
        )}
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{ad.title}</h3>
        {ad.description && (
          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {ad.description}
          </p>
        )}
        {ad.targetUrl && (
          <a
            href={safeHref(ad.targetUrl)}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={handleAdClick}
            className="mt-3 inline-flex items-center justify-center gap-1.5 w-full px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <span>{ad.ctaText || 'Visit Sponsor'}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </aside>
    );
  }

  return (
    <aside
      ref={containerRef}
      aria-label="Advertisement"
      className={`rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#121826] p-4 sm:p-5 ${className}`}
    >
      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-3">
        <span>Advertisement</span>
        <span className="font-mono">{ad.dimensions}</span>
      </div>
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        {ad.type === 'image' && ad.imageUrl && !imgFailed && (
          <a
            href={safeHref(ad.targetUrl)}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={handleAdClick}
            className="sm:w-56 shrink-0 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800"
          >
            <img
              src={ad.imageUrl}
              alt={ad.title}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full aspect-video object-cover"
            />
          </a>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
            {ad.title}
          </h3>
          {ad.description && (
            <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              {ad.description}
            </p>
          )}
        </div>
        {ad.targetUrl && (
          <a
            href={safeHref(ad.targetUrl)}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={handleAdClick}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <span>{ad.ctaText || 'Learn more'}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    </aside>
  );
}
