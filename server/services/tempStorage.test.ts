import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveSafeDownloadPath } from '../utils/ssrf';
import { TemporaryDownloadStorage } from './tempStorage';

const firstJob = '0123456789abcdefabcd';
const secondJob = 'abcdef0123456789abcd';

function createStorage(t: { after(callback: () => void): void }, ttlMs = 60_000) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-temp-storage-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const storage = new TemporaryDownloadStorage(directory, ttlMs);
  storage.ensureDirectory();
  return { directory, storage };
}

function addJobFile(directory: string, jobId: string, fileName = 'video.mp4'): string {
  const jobDirectory = resolveSafeDownloadPath(directory, jobId);
  fs.mkdirSync(jobDirectory, { recursive: true });
  const filePath = resolveSafeDownloadPath(jobDirectory, fileName);
  fs.writeFileSync(filePath, Buffer.from([1, 2, 3, 4]));
  return filePath;
}

function ageJobDirectory(directory: string, jobId: string, ageMs: number): void {
  const oldTime = new Date(Date.now() - ageMs);
  fs.utimesSync(resolveSafeDownloadPath(directory, jobId), oldTime, oldTime);
}

test('downloaded file remains until response completion then can be removed', (t) => {
  const { directory, storage } = createStorage(t);
  const filePath = addJobFile(directory, firstJob);
  const release = storage.acquireTransfer(firstJob);

  assert.equal(fs.existsSync(filePath), true);
  assert.equal(storage.removeJobFiles(firstJob), false);
  assert.equal(fs.existsSync(filePath), true);

  release();
  assert.equal(fs.existsSync(filePath), false);
});

test('failed and cancelled job cleanup removes only the named job directory', (t) => {
  const { directory, storage } = createStorage(t);
  const failedPath = addJobFile(directory, firstJob);
  const cancelledPath = addJobFile(directory, secondJob);

  assert.equal(storage.removeJobFiles(firstJob), true);
  assert.equal(fs.existsSync(failedPath), false);
  assert.equal(fs.existsSync(cancelledPath), true);
  assert.equal(storage.removeJobFiles(secondJob), true);
  assert.equal(fs.existsSync(cancelledPath), false);
});

test('simultaneous transfers and batch items do not remove another active file', (t) => {
  const { directory, storage } = createStorage(t);
  const firstPath = addJobFile(directory, firstJob);
  const secondPath = addJobFile(directory, secondJob);
  const secondStorage = new TemporaryDownloadStorage(directory, 60_000);
  const releaseFirstTransfer = storage.acquireTransfer(firstJob);
  const releaseSecondTransfer = secondStorage.acquireTransfer(firstJob);
  const releaseBatchItem = storage.acquireTransfer(secondJob);

  assert.equal(storage.removeJobFiles(firstJob), false);
  releaseFirstTransfer();
  assert.equal(fs.existsSync(firstPath), true);
  assert.equal(storage.hasActiveTransfer(firstJob), true);

  releaseSecondTransfer();
  assert.equal(fs.existsSync(firstPath), false);
  assert.equal(fs.existsSync(secondPath), true);
  releaseBatchItem();
  assert.equal(storage.removeJobFiles(secondJob), true);
  assert.equal(fs.existsSync(secondPath), false);
});

test('startup orphan cleanup honors TTL and protects active jobs and transfers', (t) => {
  const { directory, storage } = createStorage(t, 60_000);
  const orphanPath = addJobFile(directory, firstJob);
  const activeJobPath = addJobFile(directory, secondJob);
  const activeRelease = storage.acquireTransfer(secondJob);
  const activeJobRelease = new TemporaryDownloadStorage(directory, 60_000).acquireJob(secondJob);
  const unrelatedDirectory = path.join(directory, 'user-files');
  fs.mkdirSync(unrelatedDirectory);
  const unrelatedPath = path.join(unrelatedDirectory, 'keep.txt');
  fs.writeFileSync(unrelatedPath, 'keep');
  ageJobDirectory(directory, firstJob, 120_000);
  ageJobDirectory(directory, secondJob, 120_000);

  const result = storage.cleanupExpired();
  assert.deepEqual(result, {
    removedJobs: 1,
    removedFiles: 1,
    removedBytes: 4,
    skippedActive: 1,
  });
  assert.equal(fs.existsSync(orphanPath), false);
  assert.equal(fs.existsSync(activeJobPath), true);
  assert.equal(fs.existsSync(unrelatedPath), true);

  activeRelease();
  activeJobRelease();
  ageJobDirectory(directory, secondJob, 120_000);
  assert.equal(storage.cleanupExpired().removedJobs, 1);
  assert.equal(fs.existsSync(activeJobPath), false);
});

test('files younger than the configured TTL and Windows-style traversal stay safe', (t) => {
  const { directory, storage } = createStorage(t, 60_000);
  const filePath = addJobFile(directory, firstJob);
  ageJobDirectory(directory, firstJob, 30_000);

  assert.equal(storage.cleanupExpired().removedJobs, 0);
  assert.equal(fs.existsSync(filePath), true);
  assert.throws(() => resolveSafeDownloadPath(directory, '..\\..\\outside.txt'));
  assert.throws(() => resolveSafeDownloadPath(directory, '../outside.txt'));
  assert.throws(() => resolveSafeDownloadPath(directory, '..', '..', 'outside.txt'));
});

test('startup storage writability probe leaves no media or probe file behind', (t) => {
  const { directory, storage } = createStorage(t);

  storage.verifyWritable();

  assert.deepEqual(fs.readdirSync(directory), []);
});

test('storage stats count files and bytes without including history or lease metadata', (t) => {
  const { directory, storage } = createStorage(t);
  addJobFile(directory, firstJob);
  const release = storage.acquireTransfer(firstJob);

  assert.deepEqual(storage.getStats(), {
    directory: path.resolve(directory),
    temporaryMediaFiles: 1,
    totalBytes: 4,
    activeTransfers: 1,
    ttlMs: 60_000,
  });
  release();
});
