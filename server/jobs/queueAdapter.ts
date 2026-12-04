import { Queue, type ConnectionOptions } from 'bullmq';
import { Redis, type RedisOptions } from 'ioredis';
import { evaluateHostingCapabilities } from '../config/capabilities';
import { ENV, RUNTIME_TOOL_STATUS } from '../config/env';
import { repo } from '../services/repository';
import type { HostingCapabilitiesInfo } from '../../shared/types';

export const DOWNLOAD_QUEUE_NAME = 'media-downloads';

let producerRedis: Redis | null = null;
let downloadBullQueue: Queue | null = null;
let redisCompatible = false;
let redisStatusMessage = ENV.REDIS_URL
  ? 'Pending verification'
  : 'REDIS_URL not configured';

export function buildRedisOptions(url: string): RedisOptions {
  const isTls = url.trim().toLowerCase().startsWith('rediss://');
  return {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
    connectTimeout: 4500,
    retryStrategy: (times: number) => {
      if (times > 3) return null;
      return Math.min(times * 400, 1500);
    },
    ...(isTls ? { tls: {} } : {}),
  };
}

export async function initQueueAdapter(): Promise<void> {
  if (!ENV.REDIS_URL) {
    redisCompatible = false;
    redisStatusMessage = 'REDIS_URL not configured';
    return;
  }
  if (!ENV.REDIS_QUEUE_ENABLED) {
    redisCompatible = false;
    redisStatusMessage = 'Disabled via REDIS_QUEUE_ENABLED=false';
    return;
  }

  try {
    const client = new Redis(ENV.REDIS_URL, buildRedisOptions(ENV.REDIS_URL));
    client.on('error', (err) => {
      redisStatusMessage = `Redis error: ${err.message}`;
    });

    await Promise.race([
      client.connect().then(() => client.ping()),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Redis connection timed out after 4.5s')), 4500)
      ),
    ]);

    producerRedis = client;
    downloadBullQueue = new Queue(DOWNLOAD_QUEUE_NAME, {
      connection: client as unknown as ConnectionOptions,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });

    redisCompatible = true;
    redisStatusMessage = 'Connected (BullMQ compatible)';
  } catch (err) {
    redisCompatible = false;
    redisStatusMessage = (err as Error).message || 'Redis unavailable';
    if (producerRedis) {
      try {
        producerRedis.disconnect();
      } catch {
        // ignore
      }
      producerRedis = null;
    }
    downloadBullQueue = null;
    console.warn(`[Queue] BullMQ/Redis disabled (${redisStatusMessage}); using fallback queue.`);
  }
}

export async function enqueueBullJob(jobId: string): Promise<boolean> {
  if (!downloadBullQueue || !redisCompatible) return false;
  await downloadBullQueue.add('extract', { jobId }, { jobId });
  return true;
}

export function createWorkerRedisConnection(): Redis | null {
  if (!ENV.REDIS_URL || !ENV.REDIS_QUEUE_ENABLED || !redisCompatible) return null;
  const conn = new Redis(ENV.REDIS_URL, buildRedisOptions(ENV.REDIS_URL));
  conn.on('error', (err) => {
    console.error('[Worker Redis]', err.message);
  });
  return conn;
}

export function getCapabilities(): HostingCapabilitiesInfo {
  const capabilities = evaluateHostingCapabilities({
    deploymentMode: ENV.DEPLOYMENT_MODE,
    databaseMode: repo.getDatabaseMode(),
    ytdlpReady: Boolean(ENV.YTDLP_BIN),
    ffmpegReady: Boolean(ENV.FFMPEG_BIN),
    ffprobeReady: Boolean(ENV.FFPROBE_BIN),
    redisConfigured: Boolean(ENV.REDIS_URL && ENV.REDIS_QUEUE_ENABLED),
    redisCompatible,
    redisStatusMessage,
    workerSeparated: ENV.WORKER_MODE === 'separate',
    allowRenderFreeMedia: ENV.ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE,
  });
  return {
    ...capabilities,
    runtimeTools: RUNTIME_TOOL_STATUS,
  };
}

export async function closeQueueAdapter(): Promise<void> {
  if (downloadBullQueue) {
    await downloadBullQueue.close().catch(() => {});
    downloadBullQueue = null;
  }
  if (producerRedis) {
    await producerRedis.quit().catch(() => producerRedis?.disconnect());
    producerRedis = null;
  }
}
