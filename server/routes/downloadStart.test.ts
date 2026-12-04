import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { test } from 'node:test';
import { DownloadQueueCapacityError } from '../jobs/downloadQueue';
import type { AuthenticatedRequest } from '../middleware/auth';
import type { StoredJob } from '../services/repository';
import { createOutputFilename } from '../utils/filenames';
import { validatePublicHttpUrlSyntax } from '../utils/ssrf';
import { createDownloadStartHandler, type DownloadStartDependencies } from './downloadStart';
import type { DownloadJobDTO, MediaFormat, QuotaSummary } from '../../shared/types';

const quota: QuotaSummary = {
  isAuthenticated: false,
  used: 0,
  limit: 3,
  remaining: 3,
  limitReached: false,
  label: '3/3',
  planTier: 'anonymous',
  maxAllowedQuality: '1080p',
  adFree: false,
  reducedAds: false,
  canBatchDownload: false,
};

function createStoredJob(
  input: Parameters<DownloadStartDependencies['queue']['enqueueJob']>[0],
  sequence: number
): StoredJob {
  const now = new Date().toISOString();
  return {
    id: `test-job-${sequence}`,
    userId: input.userId,
    visitorId: input.visitorId,
    url: input.url,
    platform: 'Public Web Media',
    title: input.title,
    channelName: input.channelName,
    thumbnailUrl: input.thumbnailUrl,
    format: input.format,
    quality: input.quality,
    status: 'queued',
    progress: 0,
    speedText: 'Queued',
    etaText: '—',
    fileSizeBytes: null,
    fileName: null,
    filePath: null,
    downloadReady: false,
    quotaCounted: false,
    errorMessage: null,
    createdAt: now,
    completedAt: null,
    expiresAt: now,
  };
}

test('download start API accepts long Unicode titles and queues the original title', async () => {
  const queuedTitles: string[] = [];
  const cases: Array<{ title: string; format: MediaFormat }> = [
    { title: 'A'.repeat(240), format: 'mp4' },
    { title: 'B'.repeat(500), format: 'mp4' },
    { title: 'বাংলা'.repeat(100), format: 'mp4' },
    { title: '👨‍👩‍👧‍👦'.repeat(50), format: 'mp3' },
    { title: 'A short title', format: 'mp3' },
  ];

  const dependencies: DownloadStartDependencies = {
    repository: {
      getSettings: async () => ({
        anonymousDownloadLimit: 3,
        freeUserDailyLimit: 10,
        maxConcurrentDownloads: 2,
        maxAllowedGuestQuality: '1080p',
        maxAllowedFreeQuality: '1080p',
        adsEnabled: true,
        adModeOverride: 'environment',
        adsenseAutoAdsEnabled: false,
        adPlacements: {
          home_top: true,
          home_sidebar: true,
          home_middle: true,
          home_bottom: true,
          privacy_bottom: true,
          terms_bottom: true,
        },
        paymentGatewayConfigured: false,
        cookieConsentRequired: false,
      }),
      countActiveJobs: async () => 0,
      getPlanByTier: async () => {
        throw new Error('Anonymous requests should not query a user plan.');
      },
    },
    queue: {
      enqueueJob: async (input) => {
        queuedTitles.push(input.title);
        return createStoredJob(input, queuedTitles.length);
      },
    },
    getCapabilities: () => ({
      ok: true,
      deploymentMode: 'local',
      databaseMode: 'local-store',
      queueMode: 'embedded-async',
      workerSeparated: false,
      redisConfigured: false,
      redisCompatible: false,
      redisStatusMessage: 'disabled',
      engineMode: 'metadata-only',
      ytdlpReady: false,
      ffmpegReady: false,
      ffprobeReady: false,
      mediaDownloadSupported: true,
      ephemeralStorageOnly: false,
      maxAllowedResolutionOnHost: '1080p',
      limitations: [],
    }),
    checkDownloadAllowedOnHost: () => ({ allowed: true }),
    assertSafePublicUrl: async (url) => validatePublicHttpUrlSyntax(url),
  };

  const app = express();
  app.use(express.json());
  app.post(
    '/api/downloader/start',
    (req, _res, next) => {
      const authenticatedRequest = req as AuthenticatedRequest;
      authenticatedRequest.visitorId = 'test-visitor';
      authenticatedRequest.quota = quota;
      next();
    },
    createDownloadStartHandler(dependencies)
  );
  const server = app.listen(0);
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const endpoint = `http://127.0.0.1:${address.port}/api/downloader/start`;

  try {
    for (const [index, item] of cases.entries()) {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'https://example.com/media',
          title: item.title,
          format: item.format,
          quality: item.format === 'mp3' ? '192kbps' : '720p',
        }),
      });

      assert.equal(response.status, 202);
      const body = (await response.json()) as { job: DownloadJobDTO };
      assert.equal(body.job.title, item.title);
      assert.equal(queuedTitles[index], item.title);

      const filename = createOutputFilename(
        body.job.title,
        body.job.quality,
        item.format,
        body.job.id
      );
      assert.ok(filename.length <= 150);
      assert.ok(filename.endsWith(`.${item.format}`));
    }

    const invalidTitle = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://example.com/media',
        title: 'x'.repeat(5001),
        format: 'mp4',
        quality: '720p',
      }),
    });
    assert.equal(invalidTitle.status, 400);
    assert.deepEqual(await invalidTitle.json(), {
      error: 'title: Title must be 5000 characters or fewer',
      field: 'title',
    });

    const excessiveUrl = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: `https://example.com/${'x'.repeat(2000)}`,
        title: 'Normal title',
        format: 'mp4',
        quality: '720p',
      }),
    });
    assert.equal(excessiveUrl.status, 400);
    assert.deepEqual(await excessiveUrl.json(), {
      error: 'url: URL must be 2000 characters or fewer',
      field: 'url',
    });

    const privateUrl = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'http://127.0.0.1/private',
        title: 'Normal title',
        format: 'mp4',
        quality: '720p',
      }),
    });
    assert.equal(privateUrl.status, 400);
    assert.match(
      ((await privateUrl.json()) as { error: string }).error,
      /private or reserved/i
    );
    assert.equal(queuedTitles.length, cases.length);
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }
});

test('download start reports Render Free global capacity as HTTP 429', async (t) => {
  const dependencies: DownloadStartDependencies = {
    repository: {
      getSettings: async () => ({
        anonymousDownloadLimit: 3,
        freeUserDailyLimit: 10,
        maxConcurrentDownloads: 2,
        maxAllowedGuestQuality: '1080p',
        maxAllowedFreeQuality: '1080p',
        adsEnabled: true,
        adModeOverride: 'environment',
        adsenseAutoAdsEnabled: false,
        adPlacements: {
          home_top: true,
          home_sidebar: true,
          home_middle: true,
          home_bottom: true,
          privacy_bottom: true,
          terms_bottom: true,
        },
        paymentGatewayConfigured: false,
        cookieConsentRequired: false,
      }),
      countActiveJobs: async () => 0,
      getPlanByTier: async () => {
        throw new Error('Anonymous requests should not query a user plan.');
      },
    },
    queue: {
      enqueueJob: async () => {
        throw new DownloadQueueCapacityError();
      },
    },
    getCapabilities: () => ({
      ok: true,
      deploymentMode: 'render-free',
      databaseMode: 'mongodb',
      queueMode: 'embedded-async',
      workerSeparated: false,
      redisConfigured: false,
      redisCompatible: false,
      redisStatusMessage: 'disabled',
      engineMode: 'yt-dlp',
      ytdlpReady: true,
      ffmpegReady: true,
      ffprobeReady: true,
      mediaDownloadSupported: true,
      ephemeralStorageOnly: true,
      maxAllowedResolutionOnHost: '480p',
      limitations: [],
    }),
    checkDownloadAllowedOnHost: () => ({ allowed: true }),
    assertSafePublicUrl: async (url) => validatePublicHttpUrlSyntax(url),
  };
  const app = express();
  app.use(express.json());
  app.post(
    '/api/downloader/start',
    (req, _res, next) => {
      const authenticatedRequest = req as AuthenticatedRequest;
      authenticatedRequest.visitorId = 'test-visitor';
      authenticatedRequest.quota = quota;
      next();
    },
    createDownloadStartHandler(dependencies)
  );
  const server = app.listen(0);
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  }));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  const response = await fetch(`http://127.0.0.1:${address.port}/api/downloader/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: 'https://example.com/media',
      format: 'mp4',
      quality: '480p',
    }),
  });
  assert.equal(response.status, 429);
  assert.equal((await response.json()).code, 'HOST_CAPACITY');
});
