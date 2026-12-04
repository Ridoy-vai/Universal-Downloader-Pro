import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveSafeDownloadPath } from '../utils/ssrf';

const JOB_DIRECTORY_PATTERN = /^[a-f\d]{20}$/i;
const TRANSFER_LEASE_MAX_AGE_MS = 2 * 60 * 1000;
const TRANSFER_HEARTBEAT_MS = 30 * 1000;
const JOB_LOCK_MAX_AGE_MS = 2 * 60 * 1000;

export interface TemporaryCleanupResult {
  removedJobs: number;
  removedFiles: number;
  removedBytes: number;
  skippedActive: number;
}

export interface TemporaryStorageStats {
  directory: string;
  temporaryMediaFiles: number;
  totalBytes: number;
  activeTransfers: number;
  ttlMs: number;
}

export class TemporaryStorageBusyError extends Error {
  constructor() {
    super('Temporary storage is busy. Please retry.');
    this.name = 'TemporaryStorageBusyError';
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export class TemporaryDownloadStorage {
  private readonly transfersDirectory: string;
  private readonly activeJobsDirectory: string;
  private readonly cleanupPendingDirectory: string;
  private readonly jobLocksDirectory: string;
  private readonly cleanupPending = new Set<string>();

  constructor(
    readonly directory: string,
    readonly ttlMs: number,
    private readonly now: () => number = Date.now
  ) {
    this.directory = path.resolve(directory);
    this.transfersDirectory = resolveSafeDownloadPath(this.directory, '.active-transfers');
    this.activeJobsDirectory = resolveSafeDownloadPath(this.directory, '.active-jobs');
    this.cleanupPendingDirectory = resolveSafeDownloadPath(this.directory, '.cleanup-pending');
    this.jobLocksDirectory = resolveSafeDownloadPath(this.directory, '.job-locks');
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
      throw new Error('Temporary download TTL must be a positive integer.');
    }
  }

  ensureDirectory(): void {
    fs.mkdirSync(this.directory, { recursive: true });
    const rootStat = fs.lstatSync(this.directory);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      throw new Error('Temporary download directory must be a real directory.');
    }
  }

  verifyWritable(): void {
    this.ensureDirectory();
    const probePath = resolveSafeDownloadPath(
      this.directory,
      `.write-check-${crypto.randomBytes(8).toString('hex')}`
    );
    let fileDescriptor: number | null = null;
    try {
      fileDescriptor = fs.openSync(probePath, 'wx', 0o600);
      fs.writeSync(fileDescriptor, 'temporary-storage-write-check');
      fs.fsyncSync(fileDescriptor);
    } finally {
      try {
        if (fileDescriptor !== null) fs.closeSync(fileDescriptor);
      } finally {
        try {
          fs.unlinkSync(probePath);
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
      }
    }
  }

  private jobDirectory(jobId: string): string {
    if (!JOB_DIRECTORY_PATTERN.test(jobId)) {
      throw new Error('Invalid temporary download job ID.');
    }
    return resolveSafeDownloadPath(this.directory, jobId);
  }

  private acquireJobLock(jobId: string): (() => void) | null {
    this.ensureDirectory();
    fs.mkdirSync(this.jobLocksDirectory, { recursive: true });
    const lockDirectoryStat = fs.lstatSync(this.jobLocksDirectory);
    if (!lockDirectoryStat.isDirectory() || lockDirectoryStat.isSymbolicLink()) {
      throw new Error('Temporary job lock directory must be a real directory.');
    }
    const lockPath = resolveSafeDownloadPath(this.jobLocksDirectory, `${jobId}.lock`);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        fs.mkdirSync(lockPath);
        const heartbeat = setInterval(() => {
          const currentTime = new Date(this.now());
          try {
            fs.utimesSync(lockPath, currentTime, currentTime);
          } catch (error) {
            console.error(`[Cleanup] Failed refreshing storage lock for job ${jobId}:`, error);
          }
        }, TRANSFER_HEARTBEAT_MS);
        heartbeat.unref();
        return () => {
          clearInterval(heartbeat);
          try {
            fs.rmdirSync(lockPath);
          } catch (error) {
            if (!isMissing(error)) {
              console.error(`[Cleanup] Failed releasing storage lock for job ${jobId}:`, error);
            }
          }
        };
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
          throw error;
        }
        let stat: fs.Stats;
        try {
          stat = fs.lstatSync(lockPath);
        } catch (statError) {
          if (isMissing(statError)) continue;
          throw statError;
        }
        if (!stat.isDirectory() || stat.isSymbolicLink()) {
          throw new Error('Temporary job lock must be a real directory.');
        }
        if (this.now() - stat.mtimeMs <= JOB_LOCK_MAX_AGE_MS) return null;
        fs.rmSync(lockPath, { recursive: true, force: true });
      }
    }
    return null;
  }

  private leaseFiles(jobId?: string, leaseDirectory = this.transfersDirectory): string[] {
    if (!fs.existsSync(leaseDirectory)) return [];
    const directoryStat = fs.lstatSync(leaseDirectory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      throw new Error('Temporary transfer lease directory must be a real directory.');
    }
    const entries = fs.readdirSync(leaseDirectory, { withFileTypes: true });
    const prefix = jobId ? `${jobId}.` : null;
    const active: string[] = [];
    const now = this.now();
    for (const entry of entries) {
      if (!entry.isFile() || (prefix && !entry.name.startsWith(prefix))) continue;
      const leasePath = resolveSafeDownloadPath(leaseDirectory, entry.name);
      let leaseStat: fs.Stats;
      try {
        leaseStat = fs.statSync(leasePath);
      } catch (error) {
        if (isMissing(error)) continue;
        throw error;
      }
      const age = now - leaseStat.mtimeMs;
      if (age <= TRANSFER_LEASE_MAX_AGE_MS) {
        active.push(leasePath);
      } else {
        try {
          fs.unlinkSync(leasePath);
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
      }
    }
    return active;
  }

  hasActiveTransfer(jobId: string): boolean {
    return this.leaseFiles(jobId, this.transfersDirectory).length > 0;
  }

  hasActiveJob(jobId: string): boolean {
    return this.leaseFiles(jobId, this.activeJobsDirectory).length > 0;
  }

  private acquireLease(jobId: string, leaseDirectory: string): () => void {
    const jobDirectory = this.jobDirectory(jobId);
    this.ensureDirectory();
    fs.mkdirSync(leaseDirectory, { recursive: true });
    const leaseDirectoryStat = fs.lstatSync(leaseDirectory);
    if (!leaseDirectoryStat.isDirectory() || leaseDirectoryStat.isSymbolicLink()) {
      throw new Error('Temporary lease directory must be a real directory.');
    }
    const leasePath = resolveSafeDownloadPath(
      leaseDirectory,
      `${jobId}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.lease`
    );
    fs.writeFileSync(leasePath, '', { flag: 'wx' });
    let released = false;
    const heartbeat = setInterval(() => {
      const currentTime = new Date(this.now());
      try {
        fs.utimesSync(leasePath, currentTime, currentTime);
      } catch (error) {
        console.error(`[Cleanup] Failed refreshing job lease for ${jobId}:`, error);
      }
    }, TRANSFER_HEARTBEAT_MS);
    heartbeat.unref();

    return () => {
      if (released) return;
      released = true;
      clearInterval(heartbeat);
      try {
        fs.unlinkSync(leasePath);
      } catch (error) {
        if (!isMissing(error)) {
          console.error(`[Cleanup] Failed releasing job lease for ${jobId}:`, error);
        }
      }
      if (
        (this.cleanupPending.has(jobId) || this.isCleanupPending(jobId)) &&
        !this.hasActiveTransfer(jobId) &&
        !this.hasActiveJob(jobId)
      ) {
        try {
          this.removeJobFiles(jobId);
        } catch (error) {
          console.error(`[Cleanup] Failed removing released job files for ${jobId}:`, error);
        }
      }
    };
  }

  acquireTransfer(jobId: string): () => void {
    const releaseLock = this.acquireJobLock(jobId);
    if (!releaseLock) {
      throw new TemporaryStorageBusyError();
    }
    try {
      if (this.isCleanupPending(jobId)) {
        throw new Error('Temporary download file is no longer available.');
      }
      const jobDirectory = this.jobDirectory(jobId);
      if (!fs.existsSync(jobDirectory)) {
        throw new Error('Temporary download file is no longer available.');
      }
      const jobStat = fs.lstatSync(jobDirectory);
      if (!jobStat.isDirectory() || jobStat.isSymbolicLink()) {
        throw new Error('Temporary download job directory is invalid.');
      }
      return this.acquireLease(jobId, this.transfersDirectory);
    } finally {
      releaseLock();
    }
  }

  acquireJob(jobId: string): () => void {
    const releaseLock = this.acquireJobLock(jobId);
    if (!releaseLock) {
      throw new TemporaryStorageBusyError();
    }
    try {
      const jobDirectory = this.jobDirectory(jobId);
      fs.mkdirSync(jobDirectory, { recursive: true });
      const jobStat = fs.lstatSync(jobDirectory);
      if (!jobStat.isDirectory() || jobStat.isSymbolicLink()) {
        throw new Error('Temporary download job directory is invalid.');
      }
      return this.acquireLease(jobId, this.activeJobsDirectory);
    } finally {
      releaseLock();
    }
  }

  removeJobFiles(jobId: string): boolean {
    const jobDirectory = this.jobDirectory(jobId);
    const releaseLock = this.acquireJobLock(jobId);
    if (!releaseLock) {
      this.writeCleanupPendingMarker(jobId);
      return false;
    }
    try {
      if (this.hasActiveTransfer(jobId) || this.hasActiveJob(jobId)) {
        this.writeCleanupPendingMarker(jobId);
        return false;
      }
      try {
        const stat = fs.lstatSync(jobDirectory);
        if (stat.isDirectory() && !stat.isSymbolicLink()) {
          fs.rmSync(jobDirectory, { recursive: true, force: true });
        }
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
      this.cleanupPending.delete(jobId);
      this.removeCleanupPendingMarker(jobId);
      return true;
    } finally {
      releaseLock();
    }
  }

  private writeCleanupPendingMarker(jobId: string): void {
    this.cleanupPending.add(jobId);
    fs.mkdirSync(this.cleanupPendingDirectory, { recursive: true });
    const pendingDirectoryStat = fs.lstatSync(this.cleanupPendingDirectory);
    if (!pendingDirectoryStat.isDirectory() || pendingDirectoryStat.isSymbolicLink()) {
      throw new Error('Temporary cleanup marker directory must be a real directory.');
    }
    fs.writeFileSync(
      resolveSafeDownloadPath(this.cleanupPendingDirectory, `${jobId}.pending`),
      '',
      { flag: 'w' }
    );
  }

  private cleanupDirectory(jobId: string): TemporaryCleanupResult | null {
    const jobDirectory = this.jobDirectory(jobId);
    const releaseLock = this.acquireJobLock(jobId);
    if (!releaseLock) return null;
    try {
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(jobDirectory);
      } catch (error) {
        if (isMissing(error)) {
          return {
            removedJobs: 0,
            removedFiles: 0,
            removedBytes: 0,
            skippedActive: 0,
          };
        }
        throw error;
      }
      if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
      if (this.hasActiveTransfer(jobId) || this.hasActiveJob(jobId)) return null;
      const totals = this.measureJobDirectory(jobDirectory);
      fs.rmSync(jobDirectory, { recursive: true, force: true });
      this.removeCleanupPendingMarker(jobId);
      this.cleanupPending.delete(jobId);
      return {
        removedJobs: 1,
        removedFiles: totals.files,
        removedBytes: totals.bytes,
        skippedActive: 0,
      };
    } finally {
      releaseLock();
    }
  }

  cleanupExpired(activeJobIds: ReadonlySet<string> = new Set()): TemporaryCleanupResult {
    this.ensureDirectory();
    const result: TemporaryCleanupResult = {
      removedJobs: 0,
      removedFiles: 0,
      removedBytes: 0,
      skippedActive: 0,
    };
    const entries = fs.readdirSync(this.directory, { withFileTypes: true });
    const now = this.now();

    for (const entry of entries) {
      if (!entry.isDirectory() || !JOB_DIRECTORY_PATTERN.test(entry.name)) continue;
      const jobDirectory = this.jobDirectory(entry.name);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(jobDirectory);
      } catch (error) {
        if (isMissing(error)) continue;
        throw error;
      }
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        continue;
      }
      const active =
        activeJobIds.has(entry.name) ||
        this.hasActiveTransfer(entry.name) ||
        this.hasActiveJob(entry.name);
      if (activeJobIds.has(entry.name)) {
        result.skippedActive += 1;
        continue;
      }
      const cleanupRequested = this.isCleanupPending(entry.name);
      if (active && !cleanupRequested) {
        result.skippedActive += 1;
        continue;
      }
      if (!cleanupRequested && now - stat.mtimeMs <= this.ttlMs) continue;
      const removed = this.cleanupDirectory(entry.name);
      if (!removed) {
        result.skippedActive += 1;
        continue;
      }
      result.removedJobs += removed.removedJobs;
      result.removedFiles += removed.removedFiles;
      result.removedBytes += removed.removedBytes;
    }
    return result;
  }

  getStats(): TemporaryStorageStats {
    this.ensureDirectory();
    let temporaryMediaFiles = 0;
    let totalBytes = 0;
    for (const entry of fs.readdirSync(this.directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || !JOB_DIRECTORY_PATTERN.test(entry.name)) continue;
      try {
        const jobDirectory = this.jobDirectory(entry.name);
        const stat = fs.lstatSync(jobDirectory);
        if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
        const totals = this.measureJobDirectory(jobDirectory);
        temporaryMediaFiles += totals.files;
        totalBytes += totals.bytes;
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
    return {
      directory: this.directory,
      temporaryMediaFiles,
      totalBytes,
      activeTransfers: this.leaseFiles().length,
      ttlMs: this.ttlMs,
    };
  }

  private measureJobDirectory(directory: string): { files: number; bytes: number } {
    let files = 0;
    let bytes = 0;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const entryPath = resolveSafeDownloadPath(directory, entry.name);
      const stat = fs.lstatSync(entryPath);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        const nested = this.measureJobDirectory(entryPath);
        files += nested.files;
        bytes += nested.bytes;
      } else if (stat.isFile()) {
        files += 1;
        bytes += stat.size;
      }
    }
    return { files, bytes };
  }

  private isCleanupPending(jobId: string): boolean {
    if (!fs.existsSync(this.cleanupPendingDirectory)) return false;
    const directoryStat = fs.lstatSync(this.cleanupPendingDirectory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      throw new Error('Temporary cleanup marker directory must be a real directory.');
    }
    const markerPath = resolveSafeDownloadPath(this.cleanupPendingDirectory, `${jobId}.pending`);
    if (!fs.existsSync(markerPath)) return false;
    let markerStat: fs.Stats;
    try {
      markerStat = fs.lstatSync(markerPath);
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
    if (!markerStat.isFile() || markerStat.isSymbolicLink()) {
      throw new Error('Temporary cleanup marker must be a regular file.');
    }
    return true;
  }

  private removeCleanupPendingMarker(jobId: string): void {
    if (!fs.existsSync(this.cleanupPendingDirectory)) return;
    const directoryStat = fs.lstatSync(this.cleanupPendingDirectory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      throw new Error('Temporary cleanup marker directory must be a real directory.');
    }
    try {
      fs.unlinkSync(resolveSafeDownloadPath(this.cleanupPendingDirectory, `${jobId}.pending`));
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
}
