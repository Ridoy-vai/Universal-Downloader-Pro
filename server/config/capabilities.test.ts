import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDownloadAllowedOnHost, evaluateHostingCapabilities } from './capabilities';

test('render-free mode disables heavy media execution by default and reports clear limitations', () => {
  const caps = evaluateHostingCapabilities({
    deploymentMode: 'render-free',
    databaseMode: 'mongodb',
    ytdlpReady: false,
    ffmpegReady: true,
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

test('render-free mode with explicit opt-in caps batch/playlists and >720p', () => {
  const caps = evaluateHostingCapabilities({
    deploymentMode: 'render-free',
    databaseMode: 'mongodb',
    ytdlpReady: true,
    ffmpegReady: true,
    redisConfigured: true,
    redisCompatible: true,
    redisStatusMessage: 'Connected',
    workerSeparated: true,
    allowRenderFreeMedia: true,
  });

  assert.equal(caps.mediaDownloadSupported, true);
  assert.equal(caps.queueMode, 'bullmq-redis');

  const batchCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: true,
    requestedQuality: '720p',
    format: 'mp4',
  });
  assert.equal(batchCheck.allowed, false);

  const uhdCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: false,
    requestedQuality: '1080p',
    format: 'mp4',
  });
  assert.equal(uhdCheck.allowed, false);

  const hdCheck = checkDownloadAllowedOnHost(caps, {
    isBatchOrPlaylist: false,
    requestedQuality: '720p',
    format: 'mp4',
  });
  assert.equal(hdCheck.allowed, true);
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
