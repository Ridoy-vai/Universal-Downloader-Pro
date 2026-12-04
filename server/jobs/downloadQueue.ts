import crypto from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { Worker, type ConnectionOptions } from 'bullmq';
import { ENV } from '../config/env';
import {
  getMaxConcurrentJobs,
  RENDER_FREE_LIMITS,
} from '../config/capabilities';
import { repo, safeDatabaseErrorDetails, type StoredJob } from '../services/repository';
import { executeMediaExtraction } from '../services/extractor';
import { detectPlatform } from '../../shared/downloaderLogic';
import type { DownloadStatus, MediaFormat } from '../../shared/types';
import { terminateProcessTree } from '../utils/processTree';
import {
  TemporaryDownloadStorage,
  TemporaryStorageBusyError,
  type TemporaryCleanupResult,
} from '../services/tempStorage';
import {
  createWorkerRedisConnection,
  DOWNLOAD_QUEUE_NAME,
  enqueueBullJob,
  getCapabilities,
} from './queueAdapter';

interface RunningJobHandle {
  cancelled: boolean;
  child: ChildProcess | null;
  finished: Promise<void>;
  finish: () => void;
  termination: Promise<void> | null;
}

export class DownloadQueueCapacityError extends Error {
  constructor() {
    super('Render Free currently allows one active download. Wait for it to finish before starting another.');
    this.name = 'DownloadQueueCapacityError';
  }
}

const CANCELLABLE_JOB_STATUSES: DownloadStatus[] = [
  'queued',
  'analyzing',
  'downloading',
  'processing',
] as const;

class DownloadQueueManager {
  private runningHandles = new Map<string, RunningJobHandle>();
  private readonly storage = new TemporaryDownloadStorage(
    ENV.DOWNLOADS_DIR,
    ENV.TEMP_DOWNLOAD_TTL_MS
  );
  private lastCleanupAt: string | null = null;
  private lastCleanupResult: (TemporaryCleanupResult & { success: true }) | {
    success: false;
    error: string;
  } | null = null;
  private storageWritable: boolean | null = null;
  private storageWriteError: string | null = null;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private bullWorker: Worker | null = null;
  private pollingInFlight = false;
  private freeAdmissionLocked = false;

  private getConcurrencyLimit(): number {
    return getMaxConcurrentJobs(ENV.DEPLOYMENT_MODE);
  }

  async startCleanupLoop(): Promise<void> {
    if (this.cleanupTimer) return;
    await this.recoverInterruptedRenderFreeJobs();
    await this.cleanupExpiredFiles();
    try {
      this.storage.verifyWritable();
      this.storageWritable = true;
      this.storageWriteError = null;
    } catch (error) {
      this.storageWritable = false;
      this.storageWriteError = 'Temporary download directory is not writable.';
      console.error('[Storage] Temporary directory write check failed:', error);
    }
    this.cleanupTimer = setInterval(() => {
      this.cleanupExpiredFiles().catch((err) => {
        console.error('[Cleanup] Error cleaning temp files:', err);
      });
    }, ENV.TEMP_DOWNLOAD_CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref();
  }

  private async recoverInterruptedRenderFreeJobs(): Promise<void> {
    if (ENV.DEPLOYMENT_MODE !== 'render-free') return;
    const interruptedJobs = await repo.failInterruptedJobs();
    for (const job of interruptedJobs) {
      try {
        this.storage.removeJobFiles(job.id);
      } catch (error) {
        console.error(
          `[Cleanup] Failed removing interrupted Render Free job ${job.id}:`,
          (error as Error).message
        );
      }
      try {
        await repo.recordDownloadHistory({
          userId: job.userId,
          visitorId: job.visitorId,
          url: job.url,
          platform: job.platform,
          title: job.title,
          channelName: job.channelName,
          thumbnailUrl: job.thumbnailUrl,
          format: job.format,
          quality: job.quality,
          fileSizeBytes: null,
          status: 'failed',
        });
      } catch (error) {
        console.error(
          `[History] Failed recording interrupted Render Free job ${job.id}:`,
          safeDatabaseErrorDetails(error)
        );
      }
    }
    if (interruptedJobs.length > 0) {
      console.warn(
        `[Worker] Marked ${interruptedJobs.length} interrupted Render Free job(s) as failed after restart.`
      );
    }
  }

  async cleanupExpiredFiles(): Promise<TemporaryCleanupResult> {
    try {
      const activeJobIds = new Set(this.runningHandles.keys());
      const result = this.storage.cleanupExpired(activeJobIds);
      this.lastCleanupAt = new Date().toISOString();
      this.lastCleanupResult = { success: true, ...result };
      return result;
    } catch (error) {
      this.lastCleanupAt = new Date().toISOString();
      this.lastCleanupResult = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown cleanup error.',
      };
      throw error;
    }
  }

  getStorageDiagnostics(activeDownloads: number) {
    return {
      ...this.storage.getStats(),
      activeDownloads,
      storageWritable: this.storageWritable,
      storageWriteError: this.storageWriteError,
      lastCleanupAt: this.lastCleanupAt,
      lastCleanupResult: this.lastCleanupResult,
    };
  }

  getStorageWritable(): boolean | null {
    return this.storageWritable;
  }

  startEmbeddedWorkerIfNeeded(): void {
    if (ENV.WORKER_MODE === 'separate') return;
    const caps = getCapabilities();
    if (caps.queueMode === 'bullmq-redis' && !this.bullWorker) {
      this.startBullWorker();
    } else if (ENV.DEPLOYMENT_MODE === 'render-free') {
      this.startMongoPollLoop();
    }
  }

  startSeparateWorker(): void {
    const caps = getCapabilities();
    if (caps.queueMode === 'bullmq-redis') {
      this.startBullWorker();
      return;
    }
    this.startMongoPollLoop();
  }

  private startBullWorker(): void {
    if (this.bullWorker) return;
    const conn = createWorkerRedisConnection();
    if (!conn) {
      this.startMongoPollLoop();
      return;
    }

    this.bullWorker = new Worker<{ jobId: string }>(
      DOWNLOAD_QUEUE_NAME,
      async (bullJob) => {
        const targetId = bullJob.data?.jobId || bullJob.id;
        if (targetId) {
          await this.processJob(String(targetId));
        }
      },
      {
        connection: conn as unknown as ConnectionOptions,
        concurrency: this.getConcurrencyLimit(),
      }
    );

    this.bullWorker.on('error', (err) => {
      console.error('[BullMQ Worker Error]', err.message);
    });
    console.log('[Worker] BullMQ worker listening on queue:', DOWNLOAD_QUEUE_NAME);
  }

  private startMongoPollLoop(): void {
    if (this.pollTimer) return;
    console.log(`[Worker] Database polling loop active (DB: ${repo.getDatabaseMode()})`);
    this.pollTimer = setInterval(() => {
      if (this.pollingInFlight) return;
      this.pollingInFlight = true;
      this.drainQueuedJobs()
        .catch((err) => {
          console.error('[Worker Poll Error]', (err as Error).message);
        })
        .finally(() => {
          this.pollingInFlight = false;
        });
    }, 1500);
  }

  private async drainQueuedJobs(): Promise<void> {
    const concurrencyLimit = this.getConcurrencyLimit();
    if (this.runningHandles.size >= concurrencyLimit) return;
    const queued = await repo.listQueuedJobs(concurrencyLimit - this.runningHandles.size);
    for (const q of queued) {
      const claimed = await repo.claimQueuedJob(q.id);
      if (claimed) {
        this.processJob(q.id).catch((err) => {
          console.error(`[Worker] Job ${q.id} failed:`, (err as Error).message);
        });
      }
    }
  }

  async stopWorkers(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    await Promise.all(
      [...this.runningHandles.keys()].map((jobId) =>
        this.cancelJob(jobId).catch((err) => {
          console.error(`[Worker] Failed to stop job ${jobId}:`, (err as Error).message);
          return null;
        })
      )
    );
    await Promise.all([...this.runningHandles.values()].map((handle) => handle.finished));
    if (this.bullWorker) {
      await this.bullWorker.close().catch(() => {});
      this.bullWorker = null;
    }
  }

  async enqueueJob(input: {
    userId: string | null;
    visitorId: string | null;
    url: string;
    title: string;
    channelName: string;
    thumbnailUrl: string;
    format: MediaFormat;
    quality: string;
  }): Promise<StoredJob> {
    const jobId = crypto.randomBytes(10).toString('hex');
    const now = new Date();
    const job: StoredJob = {
      id: jobId,
      userId: input.userId,
      visitorId: input.visitorId,
      url: input.url,
      platform: detectPlatform(input.url),
      title: input.title || 'Media Download',
      channelName: input.channelName || 'Creator',
      thumbnailUrl: input.thumbnailUrl || '',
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
      createdAt: now.toISOString(),
      completedAt: null,
      expiresAt: new Date(now.getTime() + ENV.TEMP_DOWNLOAD_TTL_MS).toISOString(),
    };

    const freeMode = ENV.DEPLOYMENT_MODE === 'render-free';
    if (freeMode && this.freeAdmissionLocked) {
      throw new DownloadQueueCapacityError();
    }
    if (freeMode) this.freeAdmissionLocked = true;
    try {
      if (
        freeMode &&
        (await repo.countActiveJobsTotal()) >= RENDER_FREE_LIMITS.maxActiveJobs
      ) {
        throw new DownloadQueueCapacityError();
      }
      await repo.createJob(job);
    } finally {
      if (freeMode) this.freeAdmissionLocked = false;
    }

    const caps = getCapabilities();
    if (caps.queueMode === 'bullmq-redis') {
      try {
        const queuedInBull = await enqueueBullJob(job.id);
        if (queuedInBull) {
          return job;
        }
      } catch (err) {
        console.warn('[Queue] Failed pushing to BullMQ, falling back:', (err as Error).message);
      }
    }

    if (!caps.workerSeparated && !freeMode) {
      this.processJob(job.id).catch((err) => {
        console.error(`[Queue] Unexpected failure for job ${job.id}:`, err);
      });
    }
    return job;
  }

  async processJob(jobId: string): Promise<void> {
    const job = await repo.getJob(jobId);
    if (
      !job ||
      !CANCELLABLE_JOB_STATUSES.includes(job.status) ||
      this.runningHandles.has(job.id) ||
      this.runningHandles.size >= this.getConcurrencyLimit()
    ) return;

    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const handle: RunningJobHandle = {
      cancelled: false,
      child: null,
      finished,
      finish,
      termination: null,
    };
    this.runningHandles.set(job.id, handle);
    let completed = false;
    let cancelCheckInFlight = false;
    let lastCancelCheckErrorAt = 0;
    const cancellationPoller = setInterval(() => {
      if (cancelCheckInFlight) return;
      cancelCheckInFlight = true;
      repo
        .getJob(job.id)
        .then((latest) => {
          if (latest?.status === 'cancelled') {
            handle.cancelled = true;
            return this.terminateHandle(handle);
          }
        })
        .catch((err) => {
          if (Date.now() - lastCancelCheckErrorAt > 30_000) {
            console.error(
              `[Worker] Cancellation state check failed for job ${job.id}:`,
              (err as Error).message
            );
            lastCancelCheckErrorAt = Date.now();
          }
        })
        .finally(() => {
          cancelCheckInFlight = false;
        });
    }, 500);
    cancellationPoller.unref();

    let releaseJobLease: (() => void) | null = null;
    try {
      try {
        releaseJobLease = this.storage.acquireJob(job.id);
      } catch (error) {
        if (error instanceof TemporaryStorageBusyError) return;
        throw error;
      }
      const started = await repo.updateJobIfStatuses(
        job.id,
        ['queued', 'analyzing'],
        { status: 'downloading', progress: 5, speedText: 'Starting' }
      );
      if (!started) return;

      const result = await executeMediaExtraction(
        {
          jobId: job.id,
          url: job.url,
          title: job.title,
          format: job.format,
          quality: job.quality,
        },
        {
          onProgress: (p) => {
            if (handle.cancelled) return;
            repo
              .updateJobIfStatuses(job.id, ['downloading', 'processing'], {
                status: p.status,
                progress: p.progress,
                speedText: p.speedText,
                etaText: p.etaText,
              })
              .catch((err) => {
                console.error(`[Worker] Progress update failed for job ${job.id}:`, (err as Error).message);
              });
          },
          registerChild: (child) => {
            handle.child = child;
            handle.termination = null;
            if (handle.cancelled) {
              this.terminateHandle(handle).catch((err) => {
                console.error(`[Worker] Failed to terminate job ${job.id}:`, (err as Error).message);
              });
            }
          },
          isCancelled: () => handle.cancelled,
        }
      );

      if (handle.cancelled) {
        throw new Error('Download cancelled by user.');
      }

      const finalizing = await repo.updateJobIfStatuses(
        job.id,
        [...CANCELLABLE_JOB_STATUSES],
        {
          status: 'finalizing',
          progress: 99,
          speedText: 'Preparing file',
          etaText: '00:00',
          fileSizeBytes: result.fileSizeBytes,
          fileName: result.fileName,
          filePath: result.filePath,
          downloadReady: false,
          quotaCounted: false,
        }
      );
      if (!finalizing) {
        throw new Error('Download was cancelled before finalization.');
      }

      if (!finalizing.quotaCounted) {
        if (finalizing.userId) {
          await repo.incrementUserDownloadCount(finalizing.userId);
        } else if (finalizing.visitorId) {
          await repo.incrementVisitorDownloadCount(finalizing.visitorId);
        }
      }

      const completedAt = new Date();
      const completedJob = await repo.updateJobIfStatuses(job.id, ['finalizing'], {
        status: 'completed',
        progress: 100,
        speedText: 'Complete',
        etaText: '00:00',
        downloadReady: true,
        quotaCounted: true,
        completedAt: completedAt.toISOString(),
        expiresAt: new Date(completedAt.getTime() + ENV.TEMP_DOWNLOAD_TTL_MS).toISOString(),
      });
      if (!completedJob) {
        throw new Error('Job finalization lost its active state before completion.');
      }
      completed = true;

      await repo.recordDownloadHistory({
        userId: job.userId,
        visitorId: job.visitorId,
        url: job.url,
        platform: job.platform,
        title: job.title,
        channelName: job.channelName,
        thumbnailUrl: job.thumbnailUrl,
        format: job.format,
        quality: job.quality,
        fileSizeBytes: result.fileSizeBytes,
        status: 'completed',
      });
    } catch (err) {
      const latest = await repo.getJob(job.id);
      if (completed || latest?.status === 'completed') {
        console.error(
          `[Worker] Completed job ${job.id} follow-up failed:`,
          safeDatabaseErrorDetails(err)
        );
        return;
      }

      const status = latest?.status === 'cancelled' || handle.cancelled ? 'cancelled' : 'failed';
      const msg = (err as Error).message || 'Download failed.';
      const changed = await repo.updateJobIfStatuses(
        job.id,
        [...CANCELLABLE_JOB_STATUSES, 'finalizing'],
        {
          status,
          speedText: status === 'cancelled' ? 'Cancelled' : 'Failed',
          etaText: '—',
          downloadReady: false,
          errorMessage: msg,
        }
      );

      const currentStatus = changed ? changed.status : (await repo.getJob(job.id))?.status;
      if (changed || currentStatus === 'cancelled') {
        try {
          this.storage.removeJobFiles(job.id);
        } catch (cleanupErr) {
          console.error(
            `[Cleanup] Failed removing temporary files for job ${job.id}:`,
            (cleanupErr as Error).message
          );
        }

        if (changed && status === 'failed') {
          await repo.recordDownloadHistory({
            userId: job.userId,
            visitorId: job.visitorId,
            url: job.url,
            platform: job.platform,
            title: job.title,
            channelName: job.channelName,
            thumbnailUrl: job.thumbnailUrl,
            format: job.format,
            quality: job.quality,
            fileSizeBytes: null,
            status: 'failed',
          });
        }
      }
    } finally {
      releaseJobLease?.();
      clearInterval(cancellationPoller);
      this.runningHandles.delete(job.id);
      handle.finish();
    }
  }

  private terminateHandle(handle: RunningJobHandle): Promise<void> {
    if (!handle.child) return Promise.resolve();
    if (!handle.termination) {
      handle.termination = terminateProcessTree(handle.child);
    }
    return handle.termination;
  }

  async cancelJob(
    jobId: string
  ): Promise<{
    job: StoredJob | null;
    cancellationAccepted: boolean;
    processStopped: boolean;
  }> {
    let current = await repo.getJob(jobId);
    if (!current) {
      return { job: null, cancellationAccepted: false, processStopped: false };
    }

    const previousStatus = current.status;
    let newlyCancelled = false;
    if (current.status !== 'cancelled' && CANCELLABLE_JOB_STATUSES.includes(current.status)) {
      const updated = await repo.updateJobIfStatuses(jobId, [...CANCELLABLE_JOB_STATUSES], {
        status: 'cancelled',
        speedText: 'Cancelled',
        etaText: '—',
        errorMessage: 'Cancelled by user.',
        downloadReady: false,
      });
      if (updated) {
        current = updated;
        newlyCancelled = true;
      } else {
        current = (await repo.getJob(jobId)) || current;
      }
    }

    const cancellationAccepted = current.status === 'cancelled';
    const handle = this.runningHandles.get(jobId);
    let processStopped =
      !getCapabilities().workerSeparated ||
      previousStatus === 'queued';
    if (cancellationAccepted && handle) {
      handle.cancelled = true;
      await this.terminateHandle(handle);
      await handle.finished;
      processStopped = true;
      current = (await repo.getJob(jobId)) || current;
    }

    if (newlyCancelled && current) {
      await repo.recordDownloadHistory({
        userId: current.userId,
        visitorId: current.visitorId,
        url: current.url,
        platform: current.platform,
        title: current.title,
        channelName: current.channelName,
        thumbnailUrl: current.thumbnailUrl,
        format: current.format,
        quality: current.quality,
        fileSizeBytes: null,
        status: 'cancelled',
      });
    }

    return { job: current, cancellationAccepted, processStopped };
  }

  acquireFileTransfer(jobId: string): () => void {
    const releaseStorageLease = this.storage.acquireTransfer(jobId);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseStorageLease();
    };
  }

  cleanupJobFiles(jobId: string): boolean {
    return this.storage.removeJobFiles(jobId);
  }

  async retryJob(existing: StoredJob): Promise<StoredJob> {
    return this.enqueueJob({
      userId: existing.userId,
      visitorId: existing.visitorId,
      url: existing.url,
      title: existing.title,
      channelName: existing.channelName,
      thumbnailUrl: existing.thumbnailUrl,
      format: existing.format,
      quality: existing.quality,
    });
  }
}

export const downloadQueue = new DownloadQueueManager();
