import fs from 'node:fs';
import { Router, type Response } from 'express';
import { checkDownloadAllowedOnHost } from '../config/capabilities';
import { ENV } from '../config/env';
import { downloadQueue } from '../jobs/downloadQueue';
import { getCapabilities } from '../jobs/queueAdapter';
import type { AuthenticatedRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  batchCreationLimiter,
  cancellationLimiter,
  downloadCreationLimiter,
  fileDownloadLimiter,
  historyLimiter,
  historyDeletionLimiter,
  metadataExtractionLimiter,
  pollingLimiter,
  retryLimiter,
} from '../middleware/rateLimits';
import { analyzeMediaUrl } from '../services/extractor';
import { repo, type HistoryOwner, type Repository, type StoredJob } from '../services/repository';
import { TemporaryStorageBusyError } from '../services/tempStorage';
import { createDownloadStartHandler, toPublicJob } from './downloadStart';
import { assertSafePublicUrl, resolveSafeDownloadPath } from '../utils/ssrf';
import { getMediaUrlLogFields } from '../utils/mediaUrlDiagnostics';
import {
  filterFormatsByMaxQuality,
  MAX_DOWNLOAD_URL_LENGTH,
  parseBatchUrls,
} from '../../shared/downloaderLogic';

const router = Router();

function canAccessJob(req: AuthenticatedRequest, job: StoredJob): boolean {
  if (req.authUser) {
    if (req.authUser.role === 'admin') return true;
    if (job.userId && job.userId === req.authUser.id) return true;
    if (job.visitorId && req.visitorId && job.visitorId === req.visitorId) return true;
    return false;
  }
  return Boolean(job.visitorId && req.visitorId && job.visitorId === req.visitorId);
}

type DownloadFileRepository = Pick<Repository, 'getJob' | 'updateJob'>;
type DownloadFileQueue = Pick<
  typeof downloadQueue,
  'acquireFileTransfer' | 'cleanupJobFiles'
>;

export function createDownloadFileHandler(
  dependencies: {
    repository: DownloadFileRepository;
    queue: DownloadFileQueue;
    downloadsDir: string;
  } = { repository: repo, queue: downloadQueue, downloadsDir: ENV.DOWNLOADS_DIR }
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const { repository, queue, downloadsDir } = dependencies;
    const job = await repository.getJob(req.params.id);
    if (!job || !canAccessJob(req, job)) {
      res.status(404).json({ error: 'Download file not found.' });
      return;
    }
    if (job.status !== 'completed') {
      res.status(400).json({ error: 'File is not ready for download.' });
      return;
    }

    const expiresAt = Date.parse(job.expiresAt);
    const expired = Number.isFinite(expiresAt) && expiresAt <= Date.now();
    if (expired || !job.filePath) {
      await repository.updateJob(job.id, {
        filePath: null,
        downloadReady: false,
        errorMessage: 'Temporary file expired and was cleaned up. Please retry the download.',
      });
      res.status(410).json({
        error: 'Temporary file expired and was cleaned up. Please retry the download.',
      });
      return;
    }
    if (!job.downloadReady || !job.fileName) {
      res.status(400).json({ error: 'File is not ready for download.' });
      return;
    }

    let safePath: string;
    try {
      safePath = resolveSafeDownloadPath(downloadsDir, job.id, job.fileName);
    } catch {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    if (!fs.existsSync(safePath)) {
      await repository.updateJob(job.id, {
        filePath: null,
        downloadReady: false,
        errorMessage: 'Temporary file expired and was cleaned up. Please retry the download.',
      });
      res.status(410).json({
        error: 'Temporary file expired and was cleaned up. Please retry the download.',
      });
      return;
    }

    let releaseTransfer: (() => void) | null = null;
    try {
      releaseTransfer = queue.acquireFileTransfer(job.id);
    } catch (error) {
      if (error instanceof TemporaryStorageBusyError) {
        res.status(503).json({
          error: 'The file is currently being cleaned up or streamed. Please retry shortly.',
        });
        return;
      }
      console.error(`[Download] Could not reserve file transfer for job ${job.id}:`, error);
      res.status(410).json({
        error: 'Temporary file expired and was cleaned up. Please retry the download.',
      });
      return;
    }

    let responseFinished = false;
    let cleanupStarted = false;
    const release = () => {
      releaseTransfer?.();
      releaseTransfer = null;
    };
    res.setHeader('Content-Type', job.format === 'mp3' ? 'audio/mpeg' : 'video/mp4');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.once('finish', () => {
      responseFinished = true;
      if (cleanupStarted) return;
      cleanupStarted = true;
      release();
      try {
        queue.cleanupJobFiles(job.id);
      } catch (error) {
        console.error(`[Cleanup] Failed removing delivered file for job ${job.id}:`, error);
      }
      repository
        .updateJob(job.id, {
          filePath: null,
          downloadReady: false,
        })
        .catch((error) => {
          console.error(`[Cleanup] Failed updating delivered job ${job.id}:`, error);
        });
    });
    res.once('close', () => {
      if (!responseFinished) release();
    });
    res.download(safePath, job.fileName, (err) => {
      if (!err) return;
      release();
      console.error(`[Download] File stream failed for job ${job.id}:`, err.message);
      if (!res.headersSent) {
        res.status(500).json({ error: 'The file could not be streamed. Please retry the download.' });
      } else if (!res.destroyed) {
        res.destroy(err);
      }
    });
  };
}

function getHistoryOwner(req: AuthenticatedRequest): HistoryOwner | null {
  if (req.authUser) return { userId: req.authUser.id };
  if (req.visitorId) return { visitorId: req.visitorId };
  return null;
}

type HistoryDeletionRepository = Pick<Repository, 'deleteHistoryRecord' | 'deleteAllHistory'>;

export function createHistoryDeletionHandlers(repository: HistoryDeletionRepository = repo) {
  return {
    deleteRecord: async (req: AuthenticatedRequest, res: Response): Promise<void> => {
      const owner = getHistoryOwner(req);
      if (!owner) {
        res.status(401).json({ error: 'A valid account or visitor identity is required.' });
        return;
      }
      const deleted = await repository.deleteHistoryRecord(req.params.id, owner);
      if (!deleted) {
        res.status(404).json({ error: 'History record not found.' });
        return;
      }
      res.json({ ok: true });
    },
    deleteAll: async (req: AuthenticatedRequest, res: Response): Promise<void> => {
      const owner = getHistoryOwner(req);
      if (!owner) {
        res.status(401).json({ error: 'A valid account or visitor identity is required.' });
        return;
      }
      const deletedCount = await repository.deleteAllHistory(owner);
      res.json({ ok: true, deletedCount });
    },
  };
}

router.get('/quota', pollingLimiter, (req: AuthenticatedRequest, res) => {
  res.json({ quota: req.quota });
});

router.get('/capabilities', pollingLimiter, (_req, res) => {
  res.json({ capabilities: getCapabilities() });
});

router.post('/analyze', metadataExtractionLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
  const url = rawUrl.trim();
  console.info('[Media URL] Analyze request received', {
    ...getMediaUrlLogFields(rawUrl),
    trimmedUrlLength: url.length,
  });
  if (!url) {
    res.status(400).json({ error: 'Please paste a public video or audio URL.' });
    return;
  }
  if (url.length > MAX_DOWNLOAD_URL_LENGTH) {
    res.status(400).json({
      error: `url: URL must be ${MAX_DOWNLOAD_URL_LENGTH} characters or fewer`,
      field: 'url',
    });
    return;
  }

  try {
    const metadata = await analyzeMediaUrl(url);
    const maxQ = req.quota?.maxAllowedQuality || '1080p';
    const filteredVideo = filterFormatsByMaxQuality(metadata.availableVideoFormats, maxQ);

    res.json({
      metadata: {
        ...metadata,
        availableVideoFormats: filteredVideo,
      },
      quota: req.quota,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Could not inspect URL.' });
  }
}));

router.post('/start', downloadCreationLimiter, asyncHandler(createDownloadStartHandler()));

router.post('/batch', batchCreationLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const quota = req.quota!;
  if (!quota.isAuthenticated) {
    res.status(401).json({
      error: 'Please sign in to use batch downloading.',
      code: 'ANON_LIMIT_REACHED',
    });
    return;
  }

  if (!quota.canBatchDownload && req.authUser?.role !== 'admin') {
    res.status(403).json({
      error: 'Batch downloading is available on Premium and Pro plans.',
    });
    return;
  }

  const rawUrls = typeof req.body?.urlsText === 'string' ? req.body.urlsText : '';
  const urls = parseBatchUrls(rawUrls, 10);
  if (urls.length === 0) {
    res.status(400).json({ error: 'Provide at least one valid public HTTP/HTTPS URL.' });
    return;
  }

  if (urls.length > quota.remaining) {
    res.status(403).json({
      error: `Batch has ${urls.length} URLs, but only ${quota.remaining} downloads remain in today's allowance.`,
    });
    return;
  }

  const format = req.body?.format === 'mp3' ? 'mp3' : 'mp4';
  const quality = typeof req.body?.quality === 'string' ? req.body.quality : format === 'mp3' ? '192kbps' : '720p';

  const caps = getCapabilities();
  const hostCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: true,
    requestedQuality: quality,
    format,
  });
  if (hostCheck.allowed === false) {
    res.status(hostCheck.status).json({
      error: hostCheck.reason,
      code: 'HOSTING_LIMITATION',
      capabilities: caps,
    });
    return;
  }

  const safeUrls: string[] = [];
  for (const raw of urls) {
    try {
      safeUrls.push((await assertSafePublicUrl(raw)).toString());
    } catch {
      continue;
    }
  }

  const jobs: StoredJob[] = [];
  for (const safe of safeUrls) {
    const job = await downloadQueue.enqueueJob({
      userId: req.authUser!.id,
      visitorId: req.visitorId || null,
      url: safe,
      title: `Batch Item (${new URL(safe).hostname})`,
      channelName: 'Batch Queue',
      thumbnailUrl: '',
      format,
      quality,
    });
    jobs.push(job);
  }

  if (jobs.length === 0) {
    res.status(400).json({ error: 'No safe public media URLs were accepted from your batch.' });
    return;
  }

  res.status(202).json({ jobs: jobs.map(toPublicJob), quota });
}));

router.get('/jobs', pollingLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const jobs = await repo.listJobsForActor(req.authUser?.id || null, req.visitorId || null);
  res.json({ jobs: jobs.map(toPublicJob), quota: req.quota });
}));

router.get('/jobs/:id', pollingLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const job = await repo.getJob(req.params.id);
  if (!job || !canAccessJob(req, job)) {
    res.status(404).json({ error: 'Download job not found.' });
    return;
  }
  res.json({ job: toPublicJob(job), quota: req.quota });
}));

router.post('/jobs/:id/cancel', cancellationLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const job = await repo.getJob(req.params.id);
  if (!job || !canAccessJob(req, job)) {
    res.status(404).json({ error: 'Download job not found.' });
    return;
  }
  let result: Awaited<ReturnType<typeof downloadQueue.cancelJob>>;
  try {
    result = await downloadQueue.cancelJob(job.id);
  } catch (err) {
    console.error(`[Download] Cancellation failed for job ${job.id}:`, (err as Error).message);
    res.status(500).json({
      error:
        'Could not confirm cancellation or verify that the media process stopped. Refresh the job status and retry if it remains active.',
    });
    return;
  }
  if (!result.job) {
    res.status(404).json({ error: 'Download job not found.' });
    return;
  }
  if (!result.cancellationAccepted) {
    res.status(409).json({
      error:
        result.job.status === 'finalizing'
          ? 'The file is being finalized and can no longer be cancelled.'
          : 'The download is no longer active and cannot be cancelled.',
      job: toPublicJob(result.job),
      cancellationAccepted: false,
    });
    return;
  }
  res.json({
    job: toPublicJob(result.job),
    cancellationAccepted: true,
    processStopped: result.processStopped,
    message: result.processStopped
      ? 'Cancellation confirmed; the media process stopped.'
      : 'Cancellation accepted; the worker will stop the media process.',
  });
}));

router.post('/jobs/:id/retry', retryLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const existing = await repo.getJob(req.params.id);
  if (!existing || !canAccessJob(req, existing)) {
    res.status(404).json({ error: 'Download job not found.' });
    return;
  }
  if (req.quota?.limitReached) {
    res.status(403).json({
      error: req.quota.isAuthenticated
        ? 'Daily download limit reached.'
        : 'Anonymous limit reached. Create a free account or sign in to continue.',
      code: req.quota.isAuthenticated ? 'DAILY_LIMIT_REACHED' : 'ANON_LIMIT_REACHED',
    });
    return;
  }
  const caps = getCapabilities();
  const hostCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: false,
    requestedQuality: existing.quality,
    format: existing.format,
  });
  if (hostCheck.allowed === false) {
    res.status(hostCheck.status).json({
      error: hostCheck.reason,
      code: 'HOSTING_LIMITATION',
      capabilities: caps,
    });
    return;
  }
  const retried = await downloadQueue.retryJob(existing);
  res.status(202).json({ job: toPublicJob(retried) });
}));

router.get(
  '/jobs/:id/file',
  fileDownloadLimiter,
  asyncHandler(createDownloadFileHandler())
);

router.get('/history', historyLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 15);
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';

  const result = await repo.listHistory({
    userId: req.authUser?.id || null,
    visitorId: req.authUser ? null : req.visitorId || null,
    page,
    limit,
    search,
    status,
  });

  res.json({
    ...result,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(result.total / limit)),
  });
}));

const historyDeletionHandlers = createHistoryDeletionHandlers();
router.delete(
  '/history/:id',
  historyDeletionLimiter,
  asyncHandler(historyDeletionHandlers.deleteRecord)
);
router.delete('/history', historyDeletionLimiter, asyncHandler(historyDeletionHandlers.deleteAll));

export default router;
