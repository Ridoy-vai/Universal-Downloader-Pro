import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkDownloadAllowedOnHost,
  clampRenderFreeResourceLimits,
  evaluateHostingCapabilities,
  getMaxConcurrentJobs,
} from './capabilities';

test('render-free mode stays disabled unless explicitly opted in', () => {
  const caps = evaluateHostingCapabilities({
    deploymentMode: 'render-free',
    databaseMode: 'mongodb',
    ytdlpReady: false,
    ffmpegReady: true,
    ffprobeReady: true,
    redisConfigured: false,
    redisCompatible: false,
    redisStatusMessage: 'Not configured',
    workerSeparated: false,
    allowRenderFreeMedia: false,
  });

  assert.equal(caps.mediaDownloadSupported, false);
  assert.equal(caps.engineMode, 'metadata-only');
  assert.equal(caps.ephemeralStorageOnly, true);
  assert.ok(caps.limitations.some((l) => l.includes('Render Free')));

  const check = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: false,
    requestedQuality: '720p',
    format: 'mp4',
  });
  assert.equal(check.allowed, false);
  if (!check.allowed) {
    assert.equal(check.status, 503);
  }
});

test('render-free opt-in permits only one bounded single-file job at 480p or lower', () => {
  const caps = evaluateHostingCapabilities({
    deploymentMode: 'render-free',
    databaseMode: 'mongodb',
    ytdlpReady: true,
    ffmpegReady: true,
    redisConfigured: false,
    redisCompatible: false,
    redisStatusMessage: 'Not configured',
    workerSeparated: false,
    allowRenderFreeMedia: true,
  });

  assert.equal(caps.mediaDownloadSupported, true);
  assert.equal(caps.queueMode, 'embedded-async');
  assert.equal(caps.maxAllowedResolutionOnHost, '480p');

  const batchCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: true,
    requestedQuality: '480p',
    format: 'mp4',
  });
  assert.equal(batchCheck.allowed, false);

  const uhdCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: false,
    requestedQuality: '720p',
    format: 'mp4',
  });
  assert.equal(uhdCheck.allowed, false);

  const hdCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: false,
    requestedQuality: '480p',
    format: 'mp4',
  });
  assert.equal(hdCheck.allowed, true);

  const bestCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: false,
    requestedQuality: 'best',
    format: 'mp4',
  });
  assert.equal(bestCheck.allowed, false);
});

test('vps mode enables full yt-dlp + separated BullMQ/Redis worker without ephemeral warnings', () => {
  const caps = evaluateHostingCapabilities({
    deploymentMode: 'vps',
    databaseMode: 'mongodb',
    ytdlpReady: true,
    ffmpegReady: true,
    redisConfigured: true,
    redisCompatible: true,
    redisStatusMessage: 'Connected',
    workerSeparated: true,
    allowRenderFreeMedia: false,
  });

  assert.equal(caps.mediaDownloadSupported, true);
  assert.equal(caps.ephemeralStorageOnly, false);
  assert.equal(caps.queueMode, 'bullmq-redis');
  assert.equal(caps.maxAllowedResolutionOnHost, 'best');

  const check = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: true,
    requestedQuality: '2160p',
    format: 'mp4',
  });
  assert.equal(check.allowed, true);
});

test('paid Render mode supports an embedded Linux toolchain and reports ephemeral job limits', () => {
  const caps = evaluateHostingCapabilities({
    deploymentMode: 'render',
    databaseMode: 'mongodb',
    ytdlpReady: true,
    ffmpegReady: true,
    ffprobeReady: true,
    redisConfigured: false,
    redisCompatible: false,
    redisStatusMessage: 'Not configured',
    workerSeparated: false,
    allowRenderFreeMedia: false,
  });

  assert.equal(caps.mediaDownloadSupported, true);
  assert.equal(caps.engineMode, 'yt-dlp');
  assert.equal(caps.ephemeralStorageOnly, true);
  assert.equal(caps.maxAllowedResolutionOnHost, 'best');
  assert.ok(caps.limitations.some((limitation) => limitation.includes('ephemeral filesystem')));
});

test('media extraction is rejected when FFprobe is unavailable', () => {
  const caps = evaluateHostingCapabilities({
    deploymentMode: 'render',
    databaseMode: 'mongodb',
    ytdlpReady: true,
    ffmpegReady: true,
    ffprobeReady: false,
    redisConfigured: false,
    redisCompatible: false,
    redisStatusMessage: 'Not configured',
    workerSeparated: false,
    allowRenderFreeMedia: false,
  });

  assert.equal(caps.mediaDownloadSupported, false);
  assert.equal(caps.ffprobeReady, false);
  const result = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: false,
    requestedQuality: '720p',
    format: 'mp4',
  });
  assert.equal(result.allowed, false);
});

test('Render Free resource settings are hard-capped and worker concurrency is one', () => {
  assert.deepEqual(
    clampRenderFreeResourceLimits({
      jobTimeoutMs: 300_000,
      maxFileSizeMb: 500,
      temporaryFileTtlMinutes: 60,
      cleanupIntervalMinutes: 10,
    }),
    {
      jobTimeoutMs: 90_000,
      maxFileSizeMb: 50,
      temporaryFileTtlMinutes: 15,
      cleanupIntervalMinutes: 2,
    }
  );
  assert.equal(getMaxConcurrentJobs('render-free'), 1);
  assert.equal(getMaxConcurrentJobs('local'), 2);
});
