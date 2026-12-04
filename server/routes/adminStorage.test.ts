import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireAdmin, type AuthenticatedRequest } from '../middleware/auth';
import type { Repository, StoredUser } from '../services/repository';
import { downloadQueue } from '../jobs/downloadQueue';
import { createAdminStorageHandler } from './admin';

function makeUser(role: 'admin' | 'user'): StoredUser {
  return {
    id: `${role}-id`,
    fullName: 'Test',
    email: `${role}@example.test`,
    passwordHistory: [],
    sessionVersion: 0,
    role,
    status: 'active',
    emailVerified: true,
    planTier: 'free',
    dailyDownloadsUsed: 0,
    dailyResetDate: new Date().toISOString().slice(0, 10),
    totalDownloads: 0,
    createdAt: new Date().toISOString(),
  };
}

test('storage diagnostics are admin-only and return storage details only to admins', async (t: TestContext) => {
  const repository = {
    async countActiveJobsTotal() { return 1; },
  } satisfies Pick<Repository, 'countActiveJobsTotal'>;
  const queue = {
    getStorageDiagnostics(activeDownloads: number) {
      return {
        directory: 'private-storage-path',
        temporaryMediaFiles: 2,
        totalBytes: 512,
        activeTransfers: 1,
        ttlMs: 1_800_000,
        activeDownloads,
        storageWritable: true,
        storageWriteError: null,
        lastCleanupAt: '2026-12-04T00:00:00.000Z',
        lastCleanupResult: {
          success: true as const,
          removedJobs: 1,
          removedFiles: 1,
          removedBytes: 512,
          skippedActive: 0,
        },
      };
    },
  } satisfies Pick<typeof downloadQueue, 'getStorageDiagnostics'>;
  const handler = createAdminStorageHandler(repository, queue);
  const app = express();
  app.use((req, _res, next) => {
    const role = req.header('x-test-role');
    if (role === 'admin' || role === 'user') {
      (req as AuthenticatedRequest).authUser = makeUser(role);
    }
    next();
  });
  app.get('/storage', requireAdmin, asyncHandler(handler));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  }));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/storage`;

  const unauthenticated = await fetch(url);
  const regularUser = await fetch(url, { headers: { 'x-test-role': 'user' } });
  const admin = await fetch(url, { headers: { 'x-test-role': 'admin' } });

  assert.equal(unauthenticated.status, 401);
  assert.equal(regularUser.status, 403);
  assert.equal(admin.status, 200);
  assert.deepEqual(await admin.json(), {
    storage: {
      directory: 'private-storage-path',
      temporaryMediaFiles: 2,
      totalBytes: 512,
      activeTransfers: 1,
      ttlMs: 1_800_000,
      activeDownloads: 1,
      storageWritable: true,
      storageWriteError: null,
      lastCleanupAt: '2026-12-04T00:00:00.000Z',
      lastCleanupResult: {
        success: true,
        removedJobs: 1,
        removedFiles: 1,
        removedBytes: 512,
        skippedActive: 0,
      },
    },
  });
});
