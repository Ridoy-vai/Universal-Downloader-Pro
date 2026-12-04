import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Response } from 'express';
import { test } from 'node:test';
import type { AuthenticatedRequest } from '../middleware/auth';
import type { Repository, StoredJob } from '../services/repository';
import { resolveSafeDownloadPath } from '../utils/ssrf';
import { createDownloadFileHandler } from './downloads';

function createJob(filePath: string, patch: Partial<StoredJob> = {}): StoredJob {
  const now = new Date();
  return {
    id: 'delivery-test-job',
    userId: null,
    visitorId: 'delivery-test-visitor',
    url: 'https://example.test/video',
    platform: 'Example',
    title: 'Test video',
    channelName: 'Example channel',
    thumbnailUrl: '',
    format: 'mp4',
    quality: '720p',
    status: 'completed',
    progress: 100,
    speedText: 'Complete',
    etaText: '00:00',
    fileSizeBytes: 4,
    fileName: 'video.mp4',
    filePath,
    downloadReady: true,
    quotaCounted: true,
    errorMessage: null,
    createdAt: now.toISOString(),
    completedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 60_000).toISOString(),
    ...patch,
  };
}

function createResponse(downloadResult: Error | null = null) {
  const listeners = new Map<string, () => void>();
  const headers = new Map<string, string>();
  const response = {
    headersSent: false,
    destroyed: false,
    statusCode: 200,
    body: undefined as unknown,
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
      return this;
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    once(event: string, listener: () => void) {
      listeners.set(event, listener);
      return this;
    },
    status(statusCode: number) {
      this.statusCode = statusCode;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
    download(_filePath: string, _fileName: string, callback: (error?: Error | null) => void) {
      this.headersSent = true;
      callback(downloadResult);
      return this;
    },
    destroy(_error?: Error) {
      this.destroyed = true;
      return this;
    },
    emit(event: string) {
      listeners.get(event)?.();
    },
  };
  return response as unknown as Response & typeof response;
}

async function createFixture(
  t: { after(callback: () => void): void },
  options: { expired?: boolean; missingFile?: boolean; streamError?: Error } = {}
) {
  const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-file-delivery-'));
  t.after(() => fs.rmSync(downloadsDir, { recursive: true, force: true }));
  const jobDir = path.join(downloadsDir, 'delivery-test-job');
  fs.mkdirSync(jobDir);
  const safePath = resolveSafeDownloadPath(downloadsDir, 'delivery-test-job', 'video.mp4');
  if (!options.missingFile) fs.writeFileSync(safePath, Buffer.from([1, 2, 3, 4]));

  let job = createJob(safePath, {
    ...(options.expired
      ? { expiresAt: new Date(Date.now() - 1_000).toISOString() }
      : {}),
  });
  const repository = {
    async getJob() {
      return job;
    },
    async updateJob(_jobId: string, patch: Partial<StoredJob>) {
      job = { ...job, ...patch };
      return job;
    },
  } satisfies Pick<Repository, 'getJob' | 'updateJob'>;
  let released = 0;
  const queue = {
    acquireFileTransfer() {
      return () => {
        released += 1;
      };
    },
    cleanupJobFiles(jobId: string) {
      fs.rmSync(path.join(downloadsDir, jobId), { recursive: true, force: true });
      return true;
    },
  };
  const handler = createDownloadFileHandler({ repository, queue, downloadsDir });
  const request = {
    params: { id: job.id },
    visitorId: job.visitorId,
  } as unknown as AuthenticatedRequest;
  const response = createResponse(options.streamError || null);
  return {
    handler,
    request,
    response,
    getJob: () => job,
    getReleased: () => released,
    safePath,
    history: [{ title: job.title, status: 'completed' }],
  };
}

test('successful file stream is retained until finish, then cleaned without deleting history', async (t) => {
  const fixture = await createFixture(t);
  await fixture.handler(fixture.request, fixture.response);

  assert.equal(fixture.response.statusCode, 200);
  assert.equal(fixture.response.getHeader('content-type'), 'video/mp4');
  assert.equal(fixture.getReleased(), 0);
  assert.equal(fs.existsSync(fixture.safePath), true);

  fixture.response.emit('finish');
  assert.equal(fixture.getReleased(), 1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(fs.existsSync(fixture.safePath), false);
  assert.equal(fixture.getJob().filePath, null);
  assert.equal(fixture.getJob().downloadReady, false);
  assert.deepEqual(fixture.history, [{ title: 'Test video', status: 'completed' }]);
});

test('interrupted file stream destroys the incomplete response and releases its transfer slot', async (t) => {
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });
  const fixture = await createFixture(t, { streamError: new Error('stream interrupted') });
  await fixture.handler(fixture.request, fixture.response);

  assert.equal(fixture.response.destroyed, true);
  assert.equal(fixture.getReleased(), 1);
  assert.equal(fs.existsSync(fixture.safePath), true);
});

test('expired or missing files return 410 and persist unavailable state for refresh', async (t) => {
  for (const options of [{ expired: true }, { missingFile: true }]) {
    const fixture = await createFixture(t, options);
    await fixture.handler(fixture.request, fixture.response);

    assert.equal(fixture.response.statusCode, 410);
    assert.equal(fixture.getJob().filePath, null);
    assert.equal(fixture.getJob().downloadReady, false);
    assert.equal(fixture.getJob().errorMessage?.includes('expired'), true);
  }
});
