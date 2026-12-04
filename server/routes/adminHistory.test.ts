import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { DownloadHistoryDTO } from '../../shared/types';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireAdmin, type AuthenticatedRequest } from '../middleware/auth';
import type { Repository, StoredUser } from '../services/repository';
import { createAdminHistoryHandlers } from './admin';

type AdminHistoryRepository = Pick<
  Repository,
  'listHistory' | 'deleteAdminHistoryRecord' | 'deleteAllAdminHistory'
>;

function makeHistory(index: number): DownloadHistoryDTO {
  return {
    id: index.toString(16).padStart(24, '0'),
    url: `https://example.test/video/${index}`,
    platform: 'Example',
    title: `Download ${index}`,
    channelName: 'Example Channel',
    thumbnailUrl: '',
    format: 'mp4',
    quality: '720p',
    fileSizeBytes: index * 100,
    status: 'completed',
    createdAt: new Date(1_700_000_000_000 + index * 1000).toISOString(),
  };
}

function makeUser(role: 'admin' | 'user'): StoredUser {
  return {
    id: role === 'admin' ? 'admin-id' : 'regular-user-id',
    fullName: 'Test',
    email: 'test@example.test',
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

async function startAdminHistoryServer(
  repository: AdminHistoryRepository,
  t: TestContext
): Promise<string> {
  const handlers = createAdminHistoryHandlers(repository);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const role = req.header('x-test-role');
    if (role === 'admin' || role === 'user') {
      (req as AuthenticatedRequest).authUser = makeUser(role);
    }
    next();
  });
  app.get('/history', requireAdmin, asyncHandler(handlers.list));
  app.delete('/history/:id', requireAdmin, asyncHandler(handlers.deleteRecord));
  app.delete('/history', requireAdmin, asyncHandler(handlers.deleteAll));

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function makeTestRepository(count: number) {
  const records = new Map(
    Array.from({ length: count }, (_value, index) => {
      const record = makeHistory(index + 1);
      return [record.id, record] as const;
    })
  );
  const users = new Set(['admin-id', 'regular-user-id']);
  const downloadFiles = new Set(['download-file-1']);

  const repository: AdminHistoryRepository = {
    async listHistory(params) {
      let allRecords = [...records.values()].sort(
        (left, right) =>
          right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id)
      );
      if (params.search) {
        const search = params.search.toLowerCase();
        allRecords = allRecords.filter((record) =>
          `${record.title} ${record.platform} ${record.url}`.toLowerCase().includes(search)
        );
      }
      if (params.status && params.status !== 'all') {
        allRecords = allRecords.filter((record) => record.status === params.status);
      }
      const total = allRecords.length;
      const page = params.page || 1;
      const limit = params.limit || 20;
      return {
        items: allRecords.slice((page - 1) * limit, page * limit),
        total,
      };
    },
    async deleteAdminHistoryRecord(id) {
      const deletedCount = records.delete(id) ? 1 : 0;
      return { deletedCount, total: records.size };
    },
    async deleteAllAdminHistory() {
      const deletedCount = records.size;
      records.clear();
      return { deletedCount, total: records.size };
    },
  };
  return { repository, records, users, downloadFiles };
}

test('admin history uses validated server-side pagination and returns stable counts', async (t) => {
  const store = makeTestRepository(23);
  const baseUrl = await startAdminHistoryServer(store.repository, t);
  const headers = { 'x-test-role': 'admin' };

  const defaultPage = await fetch(`${baseUrl}/history`, { headers });
  const defaultData = await defaultPage.json();
  assert.equal(defaultPage.status, 200);
  assert.equal(defaultData.total, 23);
  assert.equal(defaultData.page, 1);
  assert.equal(defaultData.limit, 10);
  assert.equal(defaultData.totalPages, 3);
  assert.equal(defaultData.records.length, 10);
  assert.equal(defaultData.records[0].title, 'Download 23');

  const secondPage = await fetch(`${baseUrl}/history?page=2&limit=10`, { headers });
  const secondData = await secondPage.json();
  assert.equal(secondData.records.length, 10);
  assert.equal(secondData.records[0].title, 'Download 13');

  for (const limit of [10, 25, 50, 100]) {
    const selectedPageSize = await fetch(`${baseUrl}/history?page=1&limit=${limit}`, { headers });
    const selectedData = await selectedPageSize.json();
    assert.equal(selectedData.limit, limit);
    assert.equal(selectedData.total, 23);
    assert.equal(selectedData.records.length, Math.min(23, limit));
    assert.equal(selectedData.totalPages, Math.ceil(23 / limit));
  }
  assert.deepEqual(
    Object.keys(defaultData.records[0]).sort(),
    [
      'id',
      'url',
      'platform',
      'title',
      'channelName',
      'thumbnailUrl',
      'format',
      'quality',
      'fileSizeBytes',
      'status',
      'createdAt',
    ].sort()
  );

  const clampedPage = await fetch(`${baseUrl}/history?page=99&limit=10`, { headers });
  const clampedData = await clampedPage.json();
  assert.equal(clampedData.page, 3);
  assert.equal(clampedData.records.length, 3);

  for (const query of ['page=0', 'page=1.5', 'limit=11', 'limit=1000']) {
    const invalid = await fetch(`${baseUrl}/history?${query}`, { headers });
    assert.equal(invalid.status, 400, query);
  }
});

test('admin-only delete endpoints validate IDs and do not trust request body ownership', async (t) => {
  const store = makeTestRepository(2);
  const baseUrl = await startAdminHistoryServer(store.repository, t);
  const [recordId] = store.records.keys();

  const unauthenticated = await fetch(`${baseUrl}/history/${recordId}`, {
    method: 'DELETE',
  });
  const regularUser = await fetch(`${baseUrl}/history/${recordId}`, {
    method: 'DELETE',
    headers: { 'x-test-role': 'user' },
  });
  const regularClear = await fetch(`${baseUrl}/history`, {
    method: 'DELETE',
    headers: { 'x-test-role': 'user' },
  });
  assert.equal(unauthenticated.status, 401);
  assert.equal(regularUser.status, 403);
  assert.equal(regularClear.status, 403);
  assert.equal(store.records.size, 2);

  const invalidId = await fetch(`${baseUrl}/history/not-a-valid-id`, {
    method: 'DELETE',
    headers: { 'x-test-role': 'admin' },
  });
  assert.equal(invalidId.status, 400);
  assert.equal(store.records.size, 2);

  const missingId = await fetch(`${baseUrl}/history/${'f'.repeat(24)}`, {
    method: 'DELETE',
    headers: { 'x-test-role': 'admin' },
  });
  assert.equal(missingId.status, 404);
  assert.deepEqual(await missingId.json(), {
    error: 'History record not found.',
    deletedCount: 0,
    total: 2,
  });

  const deleted = await fetch(`${baseUrl}/history/${recordId}`, {
    method: 'DELETE',
    headers: {
      'x-test-role': 'admin',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ userId: 'regular-user-id', role: 'user' }),
  });
  assert.deepEqual(await deleted.json(), { ok: true, deletedCount: 1, total: 1 });
  assert.equal(store.records.size, 1);
  assert.deepEqual([...store.users], ['admin-id', 'regular-user-id']);
  assert.deepEqual([...store.downloadFiles], ['download-file-1']);

  const repeatedDelete = await fetch(`${baseUrl}/history/${recordId}`, {
    method: 'DELETE',
    headers: { 'x-test-role': 'admin' },
  });
  assert.equal(repeatedDelete.status, 404);
  assert.equal((await repeatedDelete.json()).total, 1);
  assert.equal(store.records.size, 1);

  const clearAll = await fetch(`${baseUrl}/history`, {
    method: 'DELETE',
    headers: { 'x-test-role': 'admin' },
  });
  assert.deepEqual(await clearAll.json(), { ok: true, deletedCount: 1, total: 0 });
  assert.equal(store.records.size, 0);
  assert.deepEqual([...store.users], ['admin-id', 'regular-user-id']);
  assert.deepEqual([...store.downloadFiles], ['download-file-1']);
});

test('deleting the last record on a page makes the previous page the valid next request', async (t) => {
  const store = makeTestRepository(11);
  const baseUrl = await startAdminHistoryServer(store.repository, t);
  const headers = { 'x-test-role': 'admin' };
  const lastPageResponse = await fetch(`${baseUrl}/history?page=2&limit=10`, { headers });
  const lastPage = await lastPageResponse.json();
  assert.equal(lastPage.records.length, 1);
  const recordId = lastPage.records[0].id;

  const deletion = await fetch(`${baseUrl}/history/${recordId}`, {
    method: 'DELETE',
    headers,
  });
  assert.deepEqual(await deletion.json(), { ok: true, deletedCount: 1, total: 10 });

  const correctedPageResponse = await fetch(`${baseUrl}/history?page=2&limit=10`, { headers });
  const correctedPage = await correctedPageResponse.json();
  assert.equal(correctedPage.page, 1);
  assert.equal(correctedPage.totalPages, 1);
  assert.equal(correctedPage.records.length, 10);
});
