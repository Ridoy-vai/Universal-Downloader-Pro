import { Router, type Response } from 'express';
import { z } from 'zod';
import { getCapabilities } from '../jobs/queueAdapter';
import { asyncHandler } from '../middleware/asyncHandler';
import { historyDeletionLimiter, historyLimiter } from '../middleware/rateLimits';
import { requireAdmin, type AuthenticatedRequest } from '../middleware/auth';
import { downloadQueue } from '../jobs/downloadQueue';
import { repo, type Repository } from '../services/repository';
import type { DownloadHistoryDTO } from '../../shared/types';

const router = Router();
router.use(requireAdmin);

const adminHistoryQuerySchema = z
  .object({
    page: z
      .string()
      .regex(/^[1-9]\d*$/)
      .default('1')
      .transform(Number)
      .pipe(z.number().int().max(1_000_000)),
    limit: z.enum(['10', '25', '50', '100']).default('10').transform(Number),
    search: z.string().trim().max(200).default(''),
    status: z.enum(['all', 'completed', 'failed', 'cancelled']).default('all'),
  })
  .strict();
const adminHistoryIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
type AdminStorageRepository = Pick<Repository, 'countActiveJobsTotal'>;
type AdminStorageQueue = Pick<typeof downloadQueue, 'getStorageDiagnostics'>;

type AdminHistoryRepository = Pick<
  Repository,
  'listHistory' | 'deleteAdminHistoryRecord' | 'deleteAllAdminHistory'
>;

export function createAdminStorageHandler(
  repository: AdminStorageRepository = repo,
  queue: AdminStorageQueue = downloadQueue
) {
  return async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const activeDownloads = await repository.countActiveJobsTotal();
    res.json({
      storage: queue.getStorageDiagnostics(activeDownloads),
    });
  };
}

export function createAdminHistoryHandlers(repository: AdminHistoryRepository = repo) {
  return {
    list: async (req: AuthenticatedRequest, res: Response): Promise<void> => {
      const parsed = adminHistoryQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid history pagination or filter parameters.' });
        return;
      }

      const { page: requestedPage, limit, search, status } = parsed.data;
      let result = await repository.listHistory({
        all: true,
        page: requestedPage,
        limit,
        search,
        status,
      });
      const totalPages = Math.max(1, Math.ceil(result.total / limit));
      const page = Math.min(requestedPage, totalPages);
      if (page !== requestedPage) {
        result = await repository.listHistory({ all: true, page, limit, search, status });
      }

      res.json({
        records: result.items.map((record: DownloadHistoryDTO) => ({
          id: record.id,
          url: record.url,
          platform: record.platform,
          title: record.title,
          channelName: record.channelName,
          thumbnailUrl: record.thumbnailUrl,
          format: record.format,
          quality: record.quality,
          fileSizeBytes: record.fileSizeBytes,
          status: record.status,
          createdAt: record.createdAt,
        })),
        total: result.total,
        page,
        limit,
        totalPages,
      });
    },
    deleteRecord: async (req: AuthenticatedRequest, res: Response): Promise<void> => {
      const parsedId = adminHistoryIdSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        res.status(400).json({ error: 'Invalid history record ID.' });
        return;
      }
      const result = await repository.deleteAdminHistoryRecord(parsedId.data);
      if (result.deletedCount === 0) {
        res.status(404).json({
          error: 'History record not found.',
          deletedCount: 0,
          total: result.total,
        });
        return;
      }
      res.json({ ok: true, ...result });
    },
    deleteAll: async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
      const result = await repository.deleteAllAdminHistory();
      res.json({ ok: true, ...result });
    },
  };
}

const adminHistoryHandlers = createAdminHistoryHandlers();

router.get('/persistence', (_req, res) => {
  res.json({ persistence: repo.getPersistenceStatus() });
});

router.get('/storage', asyncHandler(createAdminStorageHandler()));

router.get('/overview', async (_req, res) => {
  const caps = getCapabilities();
  const [stats, settings, plans, ads] = await Promise.all([
    repo.getAdminOverviewStats({
      deploymentMode: caps.deploymentMode,
      queueMode: caps.queueMode,
      engineMode: caps.engineMode,
    }),
    repo.getSettings(),
    repo.getPlans(),
    repo.listAds(false),
  ]);
  res.json({ stats, capabilities: caps, settings, plans, ads });
});

router.get('/users', async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 15)));
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  const [{ items, total }, settings] = await Promise.all([
    repo.listUsers(page, limit, search),
    repo.getSettings(),
  ]);

  res.json({
    users: items.map((u) => repo.toPublicUser(u, settings.freeUserDailyLimit)),
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
});

router.patch('/users/:id', async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    status: z.enum(['active', 'blocked']).optional(),
    role: z.enum(['user', 'admin']).optional(),
    planTier: z.enum(['free', 'premium', 'pro']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user update payload.' });
    return;
  }

  if (req.params.id === req.authUser!.id) {
    if (parsed.data.status === 'blocked' || parsed.data.role === 'user') {
      res.status(400).json({ error: 'You cannot block or demote your own admin account.' });
      return;
    }
  }

  const updated = await repo.updateUser(req.params.id, parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const settings = await repo.getSettings();
  res.json({ user: repo.toPublicUser(updated, settings.freeUserDailyLimit) });
});

router.get('/history', historyLimiter, asyncHandler(adminHistoryHandlers.list));
router.delete(
  '/history/:id',
  historyDeletionLimiter,
  asyncHandler(adminHistoryHandlers.deleteRecord)
);
router.delete('/history', historyDeletionLimiter, asyncHandler(adminHistoryHandlers.deleteAll));

router.patch('/settings', async (req, res) => {
  const schema = z.object({
    anonymousDownloadLimit: z.number().int().min(0).max(100).optional(),
    freeUserDailyLimit: z.number().int().min(1).max(1000).optional(),
    maxConcurrentDownloads: z.number().int().min(1).max(20).optional(),
    maxAllowedGuestQuality: z.enum(['360p', '480p', '720p', '1080p', '1440p', '2160p', 'best']).optional(),
    maxAllowedFreeQuality: z.enum(['360p', '480p', '720p', '1080p', '1440p', '2160p', 'best']).optional(),
    adsEnabled: z.boolean().optional(),
    adModeOverride: z.enum(['environment', 'disabled', 'test', 'adsense']).optional(),
    adsenseAutoAdsEnabled: z.boolean().optional(),
    cookieConsentRequired: z.boolean().optional(),
    adPlacements: z
      .object({
        home_top: z.boolean(),
        home_sidebar: z.boolean(),
        home_middle: z.boolean(),
        home_bottom: z.boolean(),
        privacy_bottom: z.boolean(),
        terms_bottom: z.boolean(),
      })
      .partial()
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings.' });
    return;
  }

  const current = await repo.getSettings();
  const updated = await repo.updateSettings({
    ...parsed.data,
    adPlacements: parsed.data.adPlacements
      ? { ...current.adPlacements, ...parsed.data.adPlacements }
      : current.adPlacements,
  });
  res.json({ settings: updated });
});

router.get('/ads', async (_req, res) => {
  const ads = await repo.listAds(false);
  res.json({ ads });
});

const adPayloadSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(300).default(''),
  placement: z.enum([
    'header',
    'homepage_banner',
    'between_sections',
    'sidebar',
    'footer',
    'user_dashboard',
  ]),
  type: z.enum(['image', 'text', 'adsense']),
  imageUrl: z.string().trim().max(500).optional().default(''),
  targetUrl: z.string().trim().max(500).optional().default(''),
  ctaText: z.string().trim().max(40).optional().default('Learn more'),
  dimensions: z.string().trim().min(3).max(30).default('728x90'),
  adsenseSlotId: z.string().trim().max(60).optional().default(''),
  startDate: z.string(),
  endDate: z.string(),
  enabled: z.boolean().default(true),
});

router.post('/ads', async (req, res) => {
  const parsed = adPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid advertisement data.' });
    return;
  }
  const ad = await repo.createAd(parsed.data);
  res.status(201).json({ ad });
});

router.patch('/ads/:id', async (req, res) => {
  const parsed = adPayloadSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update data.' });
    return;
  }
  const ad = await repo.updateAd(req.params.id, parsed.data);
  if (!ad) {
    res.status(404).json({ error: 'Advertisement not found.' });
    return;
  }
  res.json({ ad });
});

router.delete('/ads/:id', async (req, res) => {
  const ok = await repo.deleteAd(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Advertisement not found.' });
    return;
  }
  res.json({ ok: true });
});

router.patch('/plans/:id', async (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(50).optional(),
    tagline: z.string().trim().min(2).max(160).optional(),
    monthlyPriceUsd: z.number().min(0).max(999).optional(),
    dailyDownloadLimit: z.number().int().min(1).max(10000).optional(),
    maxQuality: z.enum(['360p', '480p', '720p', '1080p', '1440p', '2160p', 'best']).optional(),
    maxConcurrentDownloads: z.number().int().min(1).max(20).optional(),
    batchDownloadEnabled: z.boolean().optional(),
    playlistDownloadEnabled: z.boolean().optional(),
    adFree: z.boolean().optional(),
    reducedAds: z.boolean().optional(),
    priorityQueue: z.boolean().optional(),
    active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan update.' });
    return;
  }
  const updated = await repo.updatePlan(req.params.id, parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'Plan not found.' });
    return;
  }
  res.json({ plan: updated });
});

export default router;
