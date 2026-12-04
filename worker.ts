import 'dotenv/config';
import { ENV, RUNTIME_TOOL_STATUS } from './server/config/env';
import { downloadQueue } from './server/jobs/downloadQueue';
import { closeQueueAdapter, getCapabilities, initQueueAdapter } from './server/jobs/queueAdapter';
import { repo } from './server/services/repository';

async function startWorker() {
  await repo.init();
  await initQueueAdapter();
  await downloadQueue.startCleanupLoop();
  downloadQueue.startSeparateWorker();

  const caps = getCapabilities();
  console.log(
    `[Universal Downloader Pro Worker] Running (Mode: ${caps.deploymentMode}, DB: ${caps.databaseMode}, Queue: ${caps.queueMode}, Engine: ${caps.engineMode})`
  );
  console.info(
    `[Runtime] OS=${RUNTIME_TOOL_STATUS.platform} Node=${RUNTIME_TOOL_STATUS.nodeVersion} ` +
      `yt-dlp=${RUNTIME_TOOL_STATUS.ytDlp.version || 'unavailable'} ` +
      `yt-dlp-cookies=${RUNTIME_TOOL_STATUS.ytDlpCookies.available ? 'configured' : RUNTIME_TOOL_STATUS.ytDlpCookies.configured ? 'invalid' : 'none'} ` +
      `FFmpeg=${RUNTIME_TOOL_STATUS.ffmpeg.version || 'unavailable'} ` +
      `FFprobe=${RUNTIME_TOOL_STATUS.ffprobe.version || 'unavailable'}`
  );
  if (RUNTIME_TOOL_STATUS.ytDlpCookies.configured && RUNTIME_TOOL_STATUS.ytDlpCookies.error) {
    console.warn('[yt-dlp] Cookies configuration invalid at startup:', RUNTIME_TOOL_STATUS.ytDlpCookies.error);
  }
  console.info(
    `[Storage] Temporary directory=${ENV.DOWNLOADS_DIR} writable=${downloadQueue.getStorageWritable()}`
  );
  if (caps.limitations.length > 0) {
    console.log('[Worker Limitations]', caps.limitations.join(' | '));
  }

  const shutdown = async (signal: string) => {
    console.log(`[Worker] Received ${signal}, shutting down gracefully...`);
    await downloadQueue.stopWorkers();
    await closeQueueAdapter();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

startWorker().catch((err) => {
  console.error('[Worker] Fatal startup error:', err);
  process.exit(1);
});
