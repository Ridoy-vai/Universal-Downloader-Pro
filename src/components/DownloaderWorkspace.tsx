import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clipboard,
  Download,
  FileAudio,
  FileVideo,
  Link2,
  ListVideo,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { ApiError, apiFetch, apiRequest, apiUrl } from '../lib/api';
import {
  hasActiveDownloadJobs,
  mergeDownloadJobs,
  transferDownloadOnce,
  type DownloadDeliveryStatus,
} from '../lib/downloadDelivery';
import {
  createClearedUrlInputState,
  readClipboardUrl,
  shouldShowClearUrlButton,
} from '../lib/urlInput';
import {
  detectPlatform,
  formatBytes,
  formatDuration,
  MAX_DOWNLOAD_TITLE_LENGTH,
  MAX_DOWNLOAD_URL_LENGTH,
} from '../../shared/downloaderLogic';
import type {
  DownloadJobDTO,
  HostingCapabilitiesInfo,
  MediaFormat,
  MediaMetadata,
} from '../../shared/types';

const SAMPLE_LINKS = [
  { label: 'YouTube HD Video', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' },
  { label: 'Vimeo Short Film', url: 'https://vimeo.com/76979871' },
  { label: 'YouTube Playlist', url: 'https://www.youtube.com/playlist?list=PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj' },
];

export function DownloaderWorkspace() {
  const { quota, user, authLoading, refreshSession, pushToast, setAuthModalOpen } = useApp();

  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [urlInput, setUrlInput] = useState('');
  const [batchInput, setBatchInput] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<MediaMetadata | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [pastingUrl, setPastingUrl] = useState(false);

  const [format, setFormat] = useState<MediaFormat>('mp4');
  const [selectedQuality, setSelectedQuality] = useState<string>('720p');
  const [selectedPlaylistUrls, setSelectedPlaylistUrls] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);

  const [jobs, setJobs] = useState<DownloadJobDTO[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [capabilities, setCapabilities] = useState<HostingCapabilitiesInfo | null>(null);
  const completedIdsRef = useRef<Set<string>>(new Set());
  const initialJobsLoadedRef = useRef(false);
  const jobsRequestInFlightRef = useRef(false);
  const pollNotBeforeRef = useRef(0);
  const autoSaveCandidatesRef = useRef<Set<string>>(new Set());
  const autoSaveStartedRef = useRef<Set<string>>(new Set());
  const cancelAttemptedRef = useRef<Set<string>>(new Set());
  const cancelRequestedRef = useRef<Set<string>>(new Set());
  const [cancelRequestedIds, setCancelRequestedIds] = useState<Set<string>>(new Set());
  const [deliveryStatuses, setDeliveryStatuses] = useState<
    Record<string, DownloadDeliveryStatus>
  >({});
  const analyzeRequestIdRef = useRef(0);

  function addNewJob(job: DownloadJobDTO): void {
    autoSaveCandidatesRef.current.add(job.id);
    setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)].slice(0, 30));
  }

  async function triggerAutoSave(job: DownloadJobDTO): Promise<void> {
    if (
      !job.downloadReady ||
      !job.fileName ||
      !autoSaveCandidatesRef.current.has(job.id) ||
      autoSaveStartedRef.current.has(job.id) ||
      cancelAttemptedRef.current.has(job.id) ||
      typeof document === 'undefined'
    ) return;

    const result = await transferDownloadOnce(
      job.id,
      job.fileName,
      autoSaveStartedRef.current,
      (id) => apiFetch(`/api/downloader/jobs/${encodeURIComponent(id)}/file`),
      (blob, fileName) => {
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = fileName;
        link.style.display = 'none';
        try {
          document.body.appendChild(link);
          link.click();
        } finally {
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
        }
      },
      (id, status) =>
        setDeliveryStatuses((current) => ({ ...current, [id]: status }))
    );

    if (result.status === 'delivered') {
      setJobs((current) =>
        current.map((item) =>
          item.id === job.id
            ? { ...item, downloadReady: false, fileExpired: true }
            : item
        )
      );
      pushToast({
        type: 'success',
        title: 'Download delivered',
        message:
          'The complete file transfer reached your browser. Your browser may prompt you to save it; the server cannot confirm whether it was written to disk.',
      });
    } else if (result.status === 'expired') {
      pushToast({
        type: 'error',
        title: 'Download file expired',
        message: result.error?.message || 'Retry the download to create a new file.',
      });
    } else if (result.status === 'failed') {
      pushToast({
        type: 'error',
        title: 'File transfer failed',
        message: `${result.error?.message || 'The transfer was interrupted.'} Use Save File to try again.`,
      });
    }
  }

  const detectedPlatform = useMemo(() => {
    if (!urlInput.trim()) return null;
    const p = detectPlatform(urlInput);
    return p === 'Unknown' ? null : p;
  }, [urlInput]);

  const loadJobs = useCallback(async () => {
    if (jobsRequestInFlightRef.current || Date.now() < pollNotBeforeRef.current) return;
    jobsRequestInFlightRef.current = true;
    try {
      const data = await apiRequest<{ jobs: DownloadJobDTO[] }>('/api/downloader/jobs');
      const incoming = data.jobs || [];
      setJobs((current) => {
        return mergeDownloadJobs(incoming, current, autoSaveCandidatesRef.current);
      });
      setCancelRequestedIds((current) => {
        const next = new Set(current);
        for (const job of incoming) {
          if (['completed', 'failed', 'cancelled'].includes(job.status)) next.delete(job.id);
        }
        cancelRequestedRef.current = next;
        return next;
      });

      for (const job of incoming) {
        if (job.fileExpired) {
          setDeliveryStatuses((current) =>
            current[job.id] === 'delivered'
              ? current
              : { ...current, [job.id]: 'expired' }
          );
        } else {
          void triggerAutoSave(job);
        }
      }

      if (!initialJobsLoadedRef.current) {
        for (const j of incoming) {
          if (j.status === 'completed') completedIdsRef.current.add(j.id);
        }
        initialJobsLoadedRef.current = true;
      } else {
        let newlyCompleted = false;
        for (const j of incoming) {
          if (
            j.status === 'completed' &&
            j.downloadReady &&
            !completedIdsRef.current.has(j.id)
          ) {
            completedIdsRef.current.add(j.id);
            newlyCompleted = true;
            pushToast({
              type: 'success',
              title: 'Download ready',
              message: `${j.title} (${j.quality} ${j.format.toUpperCase()})`,
            });
          }
        }
        if (newlyCompleted) {
          await refreshSession();
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        const retryAfterSeconds = err.data?.retryAfterSeconds;
        if (typeof retryAfterSeconds === 'number') {
          pollNotBeforeRef.current = Date.now() + retryAfterSeconds * 1000;
        }
      }
    } finally {
      jobsRequestInFlightRef.current = false;
      setJobsLoading(false);
    }
  }, [pushToast, refreshSession]);

  useEffect(() => {
    if (!authLoading) {
      loadJobs();
      apiRequest<{ capabilities: HostingCapabilitiesInfo }>('/api/downloader/capabilities')
        .then((res) => setCapabilities(res.capabilities))
        .catch(() => {});
    }
  }, [authLoading, loadJobs]);

  const hasActiveJobs = useMemo(() => hasActiveDownloadJobs(jobs), [jobs]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = setInterval(() => {
      loadJobs();
    }, 2000);
    return () => clearInterval(timer);
  }, [hasActiveJobs, loadJobs]);

  // Open registration modal automatically if anonymous user just completed 3rd download
  const prevRemainingRef = useRef<number | null>(null);
  useEffect(() => {
    if (!quota) return;
    if (!quota.isAuthenticated) {
      if (
        prevRemainingRef.current !== null &&
        prevRemainingRef.current > 0 &&
        quota.remaining === 0
      ) {
        setAuthModalOpen(true);
      }
      prevRemainingRef.current = quota.remaining;
    } else {
      prevRemainingRef.current = null;
    }
  }, [quota, setAuthModalOpen]);

  const availableFormats = useMemo(() => {
    if (!metadata) return [];
    return format === 'mp4'
      ? metadata.availableVideoFormats
      : metadata.availableAudioFormats;
  }, [format, metadata]);

  useEffect(() => {
    if (availableFormats.length > 0) {
      const exists = availableFormats.some((f) => f.quality === selectedQuality);
      if (!exists) {
        setSelectedQuality(availableFormats[Math.min(2, availableFormats.length - 1)].quality);
      }
    }
  }, [availableFormats, selectedQuality]);

  function updateUrlInput(value: string) {
    analyzeRequestIdRef.current += 1;
    setAnalyzing(false);
    setAnalyzeError(null);
    setUrlInput(value);
  }

  async function handlePasteUrl() {
    setPastingUrl(true);
    try {
      const pastedUrl = await readClipboardUrl(
        typeof navigator !== 'undefined' && navigator.clipboard
          ? () => navigator.clipboard.readText()
          : undefined
      );
      updateUrlInput(pastedUrl);
    } catch (error) {
      pushToast({
        type: 'error',
        title: 'Could not paste URL',
        message: (error as Error).message,
      });
    } finally {
      setPastingUrl(false);
    }
  }

  function handleClearUrl() {
    analyzeRequestIdRef.current += 1;
    const cleared = createClearedUrlInputState();
    setUrlInput(cleared.urlInput);
    setAnalyzeError(cleared.analyzeError);
    setMetadata(cleared.metadata);
    setThumbFailed(cleared.thumbFailed);
    setSelectedPlaylistUrls(cleared.selectedPlaylistUrls);
    setFormat(cleared.format);
    setSelectedQuality(cleared.selectedQuality);
    setAnalyzing(cleared.analyzing);
  }

  async function handleAnalyze(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!urlInput.trim()) {
      setAnalyzeError('Paste a public video or audio URL first.');
      return;
    }
    if (urlInput.trim().length > MAX_DOWNLOAD_URL_LENGTH) {
      setAnalyzeError(`URL: URL must be ${MAX_DOWNLOAD_URL_LENGTH} characters or fewer.`);
      return;
    }
    const requestId = ++analyzeRequestIdRef.current;
    setAnalyzing(true);
    setAnalyzeError(null);
    setThumbFailed(false);

    try {
      const data = await apiRequest<{ metadata: MediaMetadata }>('/api/downloader/analyze', {
        method: 'POST',
        body: JSON.stringify({ url: urlInput.trim() }),
      });
      if (requestId !== analyzeRequestIdRef.current) return;
      setMetadata(data.metadata);
      if (data.metadata.isPlaylist && data.metadata.playlistEntries) {
        setSelectedPlaylistUrls(data.metadata.playlistEntries.map((p) => p.url));
      } else {
        setSelectedPlaylistUrls([]);
      }
    } catch (err) {
      if (requestId === analyzeRequestIdRef.current) {
        setMetadata(null);
        setAnalyzeError((err as Error).message || 'Unable to inspect this URL.');
      }
    } finally {
      if (requestId === analyzeRequestIdRef.current) setAnalyzing(false);
    }
  }

  async function handleStartSingle() {
    if (!metadata) return;
    if (!metadata.isPlaylist && metadata.title.length > MAX_DOWNLOAD_TITLE_LENGTH) {
      pushToast({
        type: 'error',
        title: 'Title is too long',
        message: `title: Media title must be ${MAX_DOWNLOAD_TITLE_LENGTH} characters or fewer.`,
      });
      return;
    }
    if (metadata.url.length > MAX_DOWNLOAD_URL_LENGTH) {
      pushToast({
        type: 'error',
        title: 'URL is too long',
        message: `url: URL must be ${MAX_DOWNLOAD_URL_LENGTH} characters or fewer.`,
      });
      return;
    }
    if (quota?.limitReached && !quota.isAuthenticated) {
      setAuthModalOpen(true);
      return;
    }

    setStarting(true);
    try {
      if (metadata.isPlaylist && selectedPlaylistUrls.length > 0) {
        const urlsToQueue = selectedPlaylistUrls.slice(0, quota?.remaining ?? 3);
        if (urlsToQueue.length === 0) {
          if (!quota?.isAuthenticated) setAuthModalOpen(true);
          return;
        }
        const playlistItems = urlsToQueue.map((entryUrl) => ({
          entryUrl,
          entry: metadata.playlistEntries?.find((p) => p.url === entryUrl),
        }));
        const invalidUrl = playlistItems.find(
          (item) => item.entryUrl.length > MAX_DOWNLOAD_URL_LENGTH
        );
        if (invalidUrl) {
          pushToast({
            type: 'error',
            title: 'URL is too long',
            message: `url: URL must be ${MAX_DOWNLOAD_URL_LENGTH} characters or fewer.`,
          });
          return;
        }
        const invalidTitle = playlistItems.find(
          (item) => (item.entry?.title || metadata.title).length > MAX_DOWNLOAD_TITLE_LENGTH
        );
        if (invalidTitle) {
          pushToast({
            type: 'error',
            title: 'Title is too long',
            message: `title: Media title must be ${MAX_DOWNLOAD_TITLE_LENGTH} characters or fewer.`,
          });
          return;
        }

        for (const { entryUrl, entry } of playlistItems) {
          const response = await apiRequest<{ job: DownloadJobDTO }>('/api/downloader/start', {
            method: 'POST',
            body: JSON.stringify({
              url: entryUrl,
              title: entry?.title || metadata.title,
              channelName: metadata.channelName,
              thumbnailUrl: entry?.thumbnailUrl || metadata.thumbnailUrl,
              format,
              quality: selectedQuality,
              isPlaylist: true,
            }),
          });
          addNewJob(response.job);
        }
        pushToast({
          type: 'info',
          title: 'Playlist queued',
          message: `${urlsToQueue.length} item(s) added to background queue.`,
        });
      } else {
        const response = await apiRequest<{ job: DownloadJobDTO }>('/api/downloader/start', {
          method: 'POST',
          body: JSON.stringify({
            url: metadata.url,
            title: metadata.title,
            channelName: metadata.channelName,
            thumbnailUrl: metadata.thumbnailUrl,
            format,
            quality: selectedQuality,
          }),
        });
        addNewJob(response.job);
        pushToast({
          type: 'info',
          title: 'Extraction started',
          message: `Preparing ${selectedQuality} ${format.toUpperCase()}`,
        });
      }
      await loadJobs();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ANON_LIMIT_REACHED') {
        setAuthModalOpen(true);
      } else {
        pushToast({
          type: 'error',
          title: 'Could not start download',
          message: (err as Error).message,
        });
      }
    } finally {
      setStarting(false);
    }
  }

  async function handleStartBatch(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    setStarting(true);
    try {
      const res = await apiRequest<{ jobs: DownloadJobDTO[] }>('/api/downloader/batch', {
        method: 'POST',
        body: JSON.stringify({
          urlsText: batchInput,
          format,
          quality: format === 'mp3' ? '192kbps' : '720p',
        }),
      });
      for (const job of res.jobs) addNewJob(job);
      setBatchInput('');
      pushToast({
        type: 'success',
        title: 'Batch queued',
        message: `${res.jobs.length} URL(s) added to download queue.`,
      });
      await loadJobs();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Batch request failed',
        message: (err as Error).message,
      });
    } finally {
      setStarting(false);
    }
  }

  async function handleCancel(jobId: string) {
    if (cancelRequestedRef.current.has(jobId)) return;
    const pending = new Set(cancelRequestedRef.current).add(jobId);
    cancelRequestedRef.current = pending;
    setCancelRequestedIds(pending);
    cancelAttemptedRef.current.add(jobId);
    try {
      const response = await apiRequest<{
        job: DownloadJobDTO;
        cancellationAccepted: boolean;
        processStopped: boolean;
        message: string;
      }>(`/api/downloader/jobs/${jobId}/cancel`, { method: 'POST' });
      setJobs((current) =>
        current.map((job) => (job.id === jobId ? response.job : job))
      );
      if (response.cancellationAccepted) {
        pushToast({
          type: 'info',
          title: response.processStopped ? 'Cancellation confirmed' : 'Cancellation accepted',
          message: response.message,
        });
      }
      const next = new Set(cancelRequestedRef.current);
      next.delete(jobId);
      cancelRequestedRef.current = next;
      setCancelRequestedIds(next);
      await loadJobs();
    } catch (err) {
      const next = new Set(cancelRequestedRef.current);
      next.delete(jobId);
      cancelRequestedRef.current = next;
      setCancelRequestedIds(next);
      pushToast({ type: 'error', title: 'Cancel failed', message: (err as Error).message });
      await loadJobs();
    }
  }

  async function handleRetry(jobId: string) {
    try {
      const response = await apiRequest<{ job: DownloadJobDTO }>(
        `/api/downloader/jobs/${jobId}/retry`,
        { method: 'POST' }
      );
      addNewJob(response.job);
      await loadJobs();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ANON_LIMIT_REACHED') {
        setAuthModalOpen(true);
      } else {
        pushToast({ type: 'error', title: 'Retry failed', message: (err as Error).message });
      }
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      {/* Main Downloader Card */}
      <section
        aria-label="Media Extraction Workspace"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 sm:p-7"
      >
        {/* Top Row: Segmented Mode Switch + Live Quota */}
        <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'single'
                  ? 'bg-white dark:bg-[#1A2234] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Single URL / Playlist
            </button>
            <button
              type="button"
              onClick={() => setMode('batch')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'batch'
                  ? 'bg-white dark:bg-[#1A2234] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Batch URLs
            </button>
          </div>

          <div
            data-testid="quota-indicator"
            className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300"
          >
            <span>
              {quota?.isAuthenticated
                ? `${quota.planTier.toUpperCase()} Daily Quota:`
                : 'Guest Free Downloads:'}
            </span>
            <strong
              className={`font-mono font-semibold ${
                quota?.limitReached
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-indigo-600 dark:text-indigo-400'
              }`}
            >
              {quota ? quota.label : '—'}
            </strong>
            {quota && !quota.isAuthenticated && quota.limitReached && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="text-indigo-600 dark:text-indigo-400 font-medium hover:underline"
                >
                  Unlock Free Account
                </button>
              </>
            )}
          </div>
        </div>

        {capabilities &&
          (!capabilities.mediaDownloadSupported ||
            capabilities.deploymentMode === 'render-free') && (
            <div
              role="status"
              data-testid="hosting-limitation-banner"
              className="mb-4 flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {capabilities.limitations[capabilities.limitations.length - 1] ||
                  'Free hosting compatibility mode active: media files are temporary and heavy transcoding requires local Windows or Linux VPS mode.'}
              </span>
            </div>
          )}

        {mode === 'single' ? (
          <form onSubmit={handleAnalyze} className="space-y-4">
            <div>
              <label htmlFor="media-url-input" className="sr-only">
                Public video or audio URL
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1 min-w-0">
                  <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="media-url-input"
                    type="url"
                    value={urlInput}
                    onChange={(e) => updateUrlInput(e.target.value)}
                    placeholder="Paste YouTube, Vimeo, TikTok, Instagram, X, Reddit, or Dailymotion URL..."
                    className="w-full min-w-0 max-w-full pl-10 pr-24 py-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handlePasteUrl()}
                      disabled={pastingUrl}
                      aria-label="Paste URL from clipboard"
                      className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                    >
                      {pastingUrl ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Clipboard className="w-3.5 h-3.5" />
                      )}
                      Paste
                    </button>
                    {shouldShowClearUrlButton(urlInput) && (
                      <button
                        type="button"
                        onClick={handleClearUrl}
                        aria-label="Clear URL"
                        title="Clear URL"
                        className="inline-flex items-center justify-center rounded p-1.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={analyzing}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {analyzing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Search className="w-4 h-4" />
                  )}
                  <span>{analyzing ? 'Analyzing...' : 'Inspect Media'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <span>Try sample:</span>
                {SAMPLE_LINKS.map((sample) => (
                  <button
                    key={sample.url}
                    type="button"
                    onClick={() => updateUrlInput(sample.url)}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
              {detectedPlatform && (
                <span>
                  Detected platform:{' '}
                  <strong className="text-slate-800 dark:text-slate-200">{detectedPlatform}</strong>
                </span>
              )}
            </div>
          </form>
        ) : (
          <form onSubmit={handleStartBatch} className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="batch-urls-input"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Paste up to 10 public URLs (one per line)
              </label>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {quota?.canBatchDownload || user?.role === 'admin'
                  ? 'Batch queue enabled'
                  : 'Premium / Pro feature'}
              </span>
            </div>
            <textarea
              id="batch-urls-input"
              rows={4}
              value={batchInput}
              onChange={(e) => setBatchInput(e.target.value)}
              placeholder={'https://www.youtube.com/watch?v=aqz-KE-bpKQ\nhttps://vimeo.com/76979871'}
              className="w-full p-3.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFormat('mp4')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                    format === 'mp4'
                      ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  MP4 Video
                </button>
                <button
                  type="button"
                  onClick={() => setFormat('mp3')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                    format === 'mp3'
                      ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  MP3 Audio
                </button>
              </div>
              {quota?.canBatchDownload || user?.role === 'admin' ? (
                <button
                  type="submit"
                  disabled={starting || !batchInput.trim()}
                  className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 transition-colors"
                >
                  {starting ? 'Queueing...' : 'Queue Batch Downloads'}
                </button>
              ) : (
                <Link
                  to={user ? '/subscription' : '/register'}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                >
                  {user ? 'View Premium Plans' : 'Sign Up for Batch Queue'}
                </Link>
              )}
            </div>
          </form>
        )}

        {/* Analyze Error State */}
        {analyzeError && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700 dark:text-rose-300"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{analyzeError}</span>
          </div>
        )}

        {/* Analyzing Skeleton */}
        {analyzing && (
          <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-[240px_minmax(0,1fr)] gap-5 animate-pulse">
            <div className="aspect-video rounded-lg bg-slate-200 dark:bg-slate-800" />
            <div className="space-y-3">
              <div className="h-5 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-10 w-full rounded bg-slate-200 dark:bg-slate-800 mt-4" />
            </div>
          </div>
        )}

        {/* Analyzed Media Preview & Format Selector */}
        {!analyzing && metadata && mode === 'single' && (
          <div
            data-testid="media-preview-card"
            className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-5"
          >
            <div className="grid grid-cols-1 md:grid-cols-[250px_minmax(0,1fr)] gap-5 items-start">
              <div className="relative aspect-video rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B0F17] flex items-center justify-center">
                {!thumbFailed && metadata.thumbnailUrl ? (
                  <img
                    src={metadata.thumbnailUrl}
                    alt={metadata.title}
                    referrerPolicy="no-referrer"
                    onError={() => setThumbFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-slate-400">
                    <FileVideo className="w-8 h-8" />
                    <span className="text-xs">{metadata.platform}</span>
                  </div>
                )}
              </div>

              <div className="min-w-0 space-y-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-indigo-600 dark:text-indigo-400">
                      {metadata.platform}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="min-w-0 max-w-full wrap-anywhere">{metadata.channelName}</span>
                    {metadata.durationSeconds != null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{formatDuration(metadata.durationSeconds)}</span>
                      </>
                    )}
                    {metadata.isPlaylist && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Playlist ({metadata.playlistCount} items)</span>
                      </>
                    )}
                  </div>
                  <h2
                    title={metadata.title}
                    className="mt-1 min-w-0 max-w-full text-base sm:text-lg font-semibold text-slate-900 dark:text-white leading-snug wrap-anywhere"
                  >
                    {metadata.title}
                  </h2>
                </div>

                {/* Format + Quality Selection */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Output Format
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setFormat('mp4')}
                        className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                          format === 'mp4'
                            ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <FileVideo className="w-3.5 h-3.5" />
                        <span>MP4 Video</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormat('mp3')}
                        className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                          format === 'mp3'
                            ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <FileAudio className="w-3.5 h-3.5" />
                        <span>MP3 Audio</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="quality-select"
                      className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                    >
                      Available Quality
                    </label>
                    <select
                      id="quality-select"
                      value={selectedQuality}
                      onChange={(e) => setSelectedQuality(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {availableFormats.map((fmt) => (
                        <option key={fmt.formatId} value={fmt.quality}>
                          {fmt.label}
                          {fmt.filesizeBytes ? ` (${formatBytes(fmt.filesizeBytes)})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Playlist Selector */}
                {metadata.isPlaylist && metadata.playlistEntries && (
                  <div className="pt-2">
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 mb-2">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <ListVideo className="w-3.5 h-3.5" />
                        Select Playlist Tracks ({selectedPlaylistUrls.length}/
                        {metadata.playlistEntries.length})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedPlaylistUrls(
                            selectedPlaylistUrls.length === metadata.playlistEntries!.length
                              ? []
                              : metadata.playlistEntries!.map((e) => e.url)
                          )
                        }
                        className="text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        {selectedPlaylistUrls.length === metadata.playlistEntries.length
                          ? 'Deselect All'
                          : 'Select All'}
                      </button>
                    </div>
                    <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                      {metadata.playlistEntries.map((entry) => {
                        const checked = selectedPlaylistUrls.includes(entry.url);
                        return (
                          <label
                            key={entry.id}
                            className="flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedPlaylistUrls((prev) => [...prev, entry.url]);
                                  } else {
                                    setSelectedPlaylistUrls((prev) =>
                                      prev.filter((u) => u !== entry.url)
                                    );
                                  }
                                }}
                                className="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                              />
                              <span
                                title={entry.title}
                                className="min-w-0 truncate text-slate-800 dark:text-slate-200"
                              >
                                {entry.index}. {entry.title}
                              </span>
                            </span>
                            <span className="font-mono text-slate-500 shrink-0">
                              {formatDuration(entry.durationSeconds)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {metadata.engineMode === 'yt-dlp'
                      ? 'Live yt-dlp + FFmpeg extraction'
                      : metadata.engineMode === 'ffmpeg-preview'
                        ? 'FFmpeg local preview packager (install yt-dlp for full upstream streams)'
                        : 'Metadata inspection mode (media binary execution disabled on this host)'}
                  </p>
                  <button
                    type="button"
                    disabled={starting}
                    onClick={handleStartSingle}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {starting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>
                      {starting
                        ? 'Starting...'
                        : `Download ${format.toUpperCase()} (${selectedQuality})`}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Active & Recent Download Queue */}
      <section
        aria-label="Download Queue"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 sm:p-6"
      >
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
              Download Queue
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live extraction progress, speed, and instant file delivery
            </p>
          </div>
          <button
            type="button"
            onClick={loadJobs}
            aria-label="Refresh download queue"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {jobsLoading ? (
          <div className="space-y-3">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-16 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : jobs.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No downloads in your current session queue
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Paste a public URL above and click Inspect Media to start an extraction.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {jobs.map((job) => {
              const isCancelable = [
                'queued',
                'analyzing',
                'downloading',
                'processing',
              ].includes(job.status);
              const cancellationRequested = cancelRequestedIds.has(job.id);
              const deliveryStatus = deliveryStatuses[job.id];
              const transferring = deliveryStatus === 'transferring';
              return (
                <div
                  key={job.id}
                  data-testid="queue-job-item"
                  className="py-4 first:pt-1 last:pb-1 space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p
                        title={job.title}
                        className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate"
                      >
                        {job.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        <span>{job.platform}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono uppercase">
                          {job.format} {job.quality}
                        </span>
                        {job.fileSizeBytes && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{formatBytes(job.fileSizeBytes)}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {job.status === 'completed' &&
                        job.downloadReady &&
                        deliveryStatus !== 'expired' && (
                        <a
                          href={apiUrl(`/api/downloader/jobs/${job.id}/file`)}
                          download={job.fileName || undefined}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Save File</span>
                        </a>
                      )}
                      {isCancelable && (
                        <button
                          type="button"
                          onClick={() => handleCancel(job.id)}
                          aria-label={`Cancel ${job.title}`}
                          disabled={cancellationRequested}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 disabled:cursor-wait whitespace-nowrap"
                        >
                          {cancellationRequested ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          <span>{cancellationRequested ? 'Cancelling…' : 'Cancel'}</span>
                        </button>
                      )}
                      {(job.status === 'failed' ||
                        job.status === 'cancelled' ||
                        deliveryStatus === 'expired') && (
                        <button
                          type="button"
                          onClick={() => handleRetry(job.id)}
                          aria-label={`Retry ${job.title}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Progress & Telemetry Row */}
                  <div className="flex items-center gap-3">
                    <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${
                          job.status === 'completed'
                            ? 'bg-emerald-500'
                            : job.status === 'failed' || job.status === 'cancelled'
                              ? 'bg-rose-500'
                              : 'bg-indigo-500'
                        }`}
                        style={{ width: `${job.progress}%` }}
                      />
                    </div>
                    <div className="flex items-center gap-2 text-xs font-mono text-slate-600 dark:text-slate-400 shrink-0">
                      {job.status === 'completed' && transferring ? (
                        <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-sans font-medium">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Transferring…
                        </span>
                      ) : job.status === 'completed' && deliveryStatus === 'delivered' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-sans font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Download delivered
                        </span>
                      ) : job.status === 'completed' && deliveryStatus === 'expired' ? (
                        <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-sans font-medium">
                          <AlertCircle className="w-3.5 h-3.5" />
                          File expired
                        </span>
                      ) : job.status === 'completed' && deliveryStatus === 'failed' ? (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-sans font-medium">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Transfer failed
                        </span>
                      ) : job.status === 'completed' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-sans font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Completed
                        </span>
                      ) : job.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-sans font-medium">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Failed
                        </span>
                      ) : job.status === 'cancelled' ? (
                        <span className="text-slate-500 font-sans">Cancelled</span>
                      ) : cancellationRequested ? (
                        <span className="text-amber-600 dark:text-amber-400 font-sans">
                          Cancelling…
                        </span>
                      ) : job.status === 'finalizing' ||
                        job.status === 'queued' ||
                        job.status === 'analyzing' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-sans">
                          Preparing
                        </span>
                      ) : job.status === 'downloading' ? (
                        <>
                          <span>Downloading</span>
                          <span aria-hidden="true">·</span>
                          <span>{job.progress}%</span>
                          <span aria-hidden="true">·</span>
                          <span>{job.speedText}</span>
                          <span aria-hidden="true">·</span>
                          <span>ETA {job.etaText}</span>
                        </>
                      ) : job.status === 'processing' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-sans">
                          Processing
                        </span>
                      ) : (
                        <>
                          <span>{job.progress}%</span>
                          <span aria-hidden="true">·</span>
                          <span>{job.speedText}</span>
                          <span aria-hidden="true">·</span>
                          <span>ETA {job.etaText}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {job.errorMessage && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{job.errorMessage}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
