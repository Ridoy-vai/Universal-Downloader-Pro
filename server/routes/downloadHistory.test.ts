import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { asyncHandler } from '../middleware/asyncHandler';
import type { AuthenticatedRequest } from '../middleware/auth';
import type { HistoryOwner, Repository, StoredUser } from '../services/repository';
import { createHistoryDeletionHandlers } from './downloads';

type TestHistory = { id: string; userId: string | null; visitorId: string | null };

function makeUser(id: string): StoredUser {
  return {
    id,
    fullName: 'Test User',
    email: `${id}@example.test`,
    passwordHistory: [],
    sessionVersion: 0,
    role: 'user',
    status: 'active',
    emailVerified: true,
    planTier: 'free',
    dailyDownloadsUsed: 0,
    dailyResetDate: new Date().toISOString().slice(0, 10),
    totalDownloads: 0,
    createdAt: new Date().toISOString(),
  };
}

async function startHistoryServer(
  records: Map<string, TestHistory>,
  t: TestContext
): Promise<string> {
  const repository = {
    async deleteHistoryRecord(id: string, owner: HistoryOwner) {
      const record = records.get(id);
      if (!record) return false;
      const owns = 'userId' in owner
        ? record.userId === owner.userId
        : record.visitorId === owner.visitorId;
      if (!owns) return false;
      records.delete(id);
      return true;
    },
    async deleteAllHistory(owner: HistoryOwner) {
      let deleted = 0;
      for (const [id, record] of records) {
        const owns = 'userId' in owner
          ? record.userId === owner.userId
          : record.visitorId === owner.visitorId;
        if (owns) {
          records.delete(id);
          deleted += 1;
        }
      }
      return deleted;
    },
  } satisfies Pick<Repository, 'deleteHistoryRecord' | 'deleteAllHistory'>;
  const handlers = createHistoryDeletionHandlers(repository);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const request = req as AuthenticatedRequest;
    if (req.header('x-test-user')) request.authUser = makeUser(req.header('x-test-user')!);
    if (req.header('x-test-visitor')) request.visitorId = req.header('x-test-visitor')!;
    next();
  });
  app.delete('/history/:id', asyncHandler(handlers.deleteRecord));
  app.delete('/history', asyncHandler(handlers.deleteAll));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('history deletion uses authenticated identity and never trusts a submitted user ID', async (t) => {
  const records = new Map<string, TestHistory>([
    ['owner-record', { id: 'owner-record', userId: 'owner', visitorId: null }],
    ['other-record', { id: 'other-record', userId: 'other', visitorId: null }],
  ]);
  const baseUrl = await startHistoryServer(records, t);
  const response = await fetch(`${baseUrl}/history/owner-record`, {
    method: 'DELETE',
    headers: {
      'content-type': 'application/json',
      'x-test-user': 'owner',
    },
    body: JSON.stringify({ userId: 'other' }),
  });
  const denied = await fetch(`${baseUrl}/history/other-record`, {
    method: 'DELETE',
    headers: { 'x-test-user': 'owner' },
  });

  assert.equal(response.status, 200);
  assert.equal(denied.status, 404);
  assert.equal(records.has('owner-record'), false);
  assert.equal(records.has('other-record'), true);
});

test('clear all deletes only the authenticated user history', async (t) => {
  const records = new Map<string, TestHistory>([
    ['owner-one', { id: 'owner-one', userId: 'owner', visitorId: null }],
    ['owner-two', { id: 'owner-two', userId: 'owner', visitorId: null }],
    ['other', { id: 'other', userId: 'other', visitorId: null }],
  ]);
  const baseUrl = await startHistoryServer(records, t);
  const response = await fetch(`${baseUrl}/history`, {
    method: 'DELETE',
    headers: { 'x-test-user': 'owner' },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, deletedCount: 2 });
  assert.deepEqual([...records.keys()], ['other']);
});

test('history deletion requires an authenticated user or valid visitor identity', async (t) => {
  const records = new Map<string, TestHistory>([
    ['visitor-record', { id: 'visitor-record', userId: null, visitorId: 'visitor-one' }],
    ['other-visitor-record', { id: 'other-visitor-record', userId: null, visitorId: 'visitor-two' }],
  ]);
  const baseUrl = await startHistoryServer(records, t);
  const unauthenticated = await fetch(`${baseUrl}/history/visitor-record`, { method: 'DELETE' });
  const owned = await fetch(`${baseUrl}/history/visitor-record`, {
    method: 'DELETE',
    headers: { 'x-test-visitor': 'visitor-one' },
  });
  const notOwned = await fetch(`${baseUrl}/history/other-visitor-record`, {
    method: 'DELETE',
    headers: { 'x-test-visitor': 'visitor-one' },
  });

  assert.equal(unauthenticated.status, 401);
  assert.equal(owned.status, 200);
  assert.equal(notOwned.status, 404);
  assert.equal(records.has('other-visitor-record'), true);
});
