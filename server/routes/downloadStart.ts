import type { Response } from 'express';
import { z } from 'zod';
import { checkDownloadAllowedOnHost } from '../config/capabilities';
import {
  DownloadQueueCapacityError,
  downloadQueue,
} from '../jobs/downloadQueue';
import { getCapabilities } from '../jobs/queueAdapter';
import type { AuthenticatedRequest } from '../middleware/auth';
import { repo, type StoredJob } from '../services/repository';
import { assertSafePublicUrl } from '../utils/ssrf';
import { getMediaUrlLogFields } from '../utils/mediaUrlDiagnostics';
import { MAX_DOWNLOAD_TITLE_LENGTH, MAX_DOWNLOAD_URL_LENGTH, qualityRank } from '../../shared/downloaderLogic';
import type {
  DownloadJobDTO,
  HostingCapabilitiesInfo,
  VideoQuality,
} from '../../shared/types';

const startSchema = z.object({
  url: z.string().trim().min(5, 'URL must contain at least 5 characters').max(
    MAX_DOWNLOAD_URL_LENGTH,
    `URL must be ${MAX_DOWNLOAD_URL_LENGTH} characters or fewer`
  ),
  title: z.string().trim().max(
    MAX_DOWNLOAD_TITLE_LENGTH,
    `Title must be ${MAX_DOWNLOAD_TITLE_LENGTH} characters or fewer`
  ).optional(),
  channelName: z.string().trim().max(120).optional(),
  thumbnailUrl: z.string().trim().max(1000).optional(),
  format: z.enum(['mp4', 'mp3']),
  quality: z.string().trim().min(2).max(20),
});

export function toPublicJob(job: StoredJob): DownloadJobDTO {
  return {
    id: job.id,
    url: job.url,
    platform: job.platform,
    title: job.title,
    channelName: job.channelName,
    thumbnailUrl: job.thumbnailUrl,
    format: job.format,
    quality: job.quality,
    status: job.status,
    progress: job.progress,
    speedText: job.speedText,
    etaText: job.etaText,
    fileSizeBytes: job.fileSizeBytes,
    fileName: job.fileName,
    downloadReady: job.downloadReady,
    fileExpired: job.status === 'completed' && !job.filePath,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  };
}

export interface DownloadStartDependencies {
  repository: Pick<typeof repo, 'getSettings' | 'countActiveJobs' | 'getPlanByTier'>;
  queue: Pick<typeof downloadQueue, 'enqueueJob'>;
  getCapabilities: () => HostingCapabilitiesInfo;
  checkDownloadAllowedOnHost: typeof checkDownloadAllowedOnHost;
  assertSafePublicUrl: typeof assertSafePublicUrl;
}

const productionDependencies: DownloadStartDependencies = {
  repository: repo,
  queue: downloadQueue,
  getCapabilities,
  checkDownloadAllowedOnHost,
  assertSafePublicUrl,
};

export function createDownloadStartHandler(
  dependencies: DownloadStartDependencies = productionDependencies
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    console.info('[Media URL] Download start request received', {
      ...getMediaUrlLogFields(rawUrl),
      trimmedUrlLength: rawUrl.trim().length,
    });

    const parsed = startSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path.join('.') || 'request';
      res.status(400).json({
        error: `${field}: ${issue?.message || 'Invalid download request.'}`,
        field,
      });
      return;
    }

    const quota = req.quota!;
    if (quota.limitReached) {
      res.status(403).json({
        error: quota.isAuthenticated
          ? 'You have reached your daily download limit. Upgrade your plan for higher limits.'
          : 'You have used all 3 free anonymous downloads. Create a free account or sign in to continue.',
        code: quota.isAuthenticated ? 'DAILY_LIMIT_REACHED' : 'ANON_LIMIT_REACHED',
        quota,
      });
      return;
    }

    const settings = await dependencies.repository.getSettings();
    const userId = req.authUser?.id || null;
    const visitorId = req.visitorId || null;

    const activeCount = await dependencies.repository.countActiveJobs(userId, visitorId);
    const maxConcurrent = req.authUser
      ? Math.min(
          settings.maxConcurrentDownloads,
          (await dependencies.repository.getPlanByTier(req.authUser.planTier))
            .maxConcurrentDownloads
        )
      : Math.min(2, settings.maxConcurrentDownloads);

    if (activeCount >= maxConcurrent) {
      res.status(429).json({
        error: `Concurrent download limit (${maxConcurrent}) reached. Wait for an active job to finish.`,
      });
      return;
    }

    let requestedQuality = parsed.data.quality;
    if (parsed.data.format === 'mp4') {
      const maxQuality = quota.maxAllowedQuality;
      if (
        maxQuality !== 'best' &&
        requestedQuality !== 'best' &&
        qualityRank(requestedQuality as VideoQuality) > qualityRank(maxQuality)
      ) {
        requestedQuality = maxQuality;
      }
    }

    const capabilities = dependencies.getCapabilities();
    const hostCheck = dependencies.checkDownloadAllowedOnHost(capabilities, {
      isBatchOrPlaylist: Boolean(req.body?.isPlaylist),
      requestedQuality,
      format: parsed.data.format,
    });
    if (hostCheck.allowed === false) {
      res.status(hostCheck.status).json({
        error: hostCheck.reason,
        code: 'HOSTING_LIMITATION',
        capabilities,
      });
      return;
    }

    try {
      const safeUrl = (await dependencies.assertSafePublicUrl(parsed.data.url)).toString();
      const job = await dependencies.queue.enqueueJob({
        userId,
        visitorId,
        url: safeUrl,
        title: parsed.data.title || 'Media Download',
        channelName: parsed.data.channelName || 'Creator',
        thumbnailUrl: parsed.data.thumbnailUrl || '',
        format: parsed.data.format,
        quality: requestedQuality,
      });

      res.status(202).json({ job: toPublicJob(job), quota });
    } catch (err) {
      if (err instanceof DownloadQueueCapacityError) {
        res.status(429).json({
          error: err.message,
          code: 'HOST_CAPACITY',
        });
        return;
      }
      res.status(400).json({ error: (err as Error).message || 'Invalid target URL.' });
    }
  };
}
