import 'dotenv/config';
import { downloadQueue } from './server/jobs/downloadQueue';
import { closeQueueAdapter, getCapabilities, initQueueAdapter } from './server/jobs/queueAdapter';
import { repo } from './server/services/repository';

async function startWorker() {
  await repo.init();
  await initQueueAdapter();
  downloadQueue.startCleanupLoop();
  downloadQueue.startSeparateWorker();

  const caps = getCapabilities();
  console.log(
    `[Universal Downloader Pro Worker] Running (Mode: ${caps.deploymentMode}, DB: ${caps.databaseMode}, Queue: ${caps.queueMode}, Engine: ${caps.engineMode})`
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
