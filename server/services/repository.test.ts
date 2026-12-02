import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { test, type TestContext } from 'node:test';
import {
  AdvertisementModel,
  DownloadHistoryModel,
  DownloadModel,
  PlanModel,
  SubscriptionModel,
  SystemSettingsModel,
  UserModel,
} from '../models/mongooseModels';
import { Repository } from './repository';

function makeTempStore(t: TestContext): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'udp-repository-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, 'store.json');
}

function stubMethod(
  target: object,
  key: string,
  implementation: (...args: unknown[]) => unknown
): () => void {
  const hadOwnProperty = Object.prototype.hasOwnProperty.call(target, key);
  const originalDescriptor = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, {
    configurable: true,
    writable: true,
    value: implementation,
  });
  return () => {
    if (hadOwnProperty && originalDescriptor) {
      Object.defineProperty(target, key, originalDescriptor);
    } else {
      Reflect.deleteProperty(target, key);
    }
  };
}

test('configured MongoDB failure aborts startup without creating or loading JSON storage', async (t) => {
  const localStorePath = makeTempStore(t);
  const errors: unknown[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => {
    errors.push(args[1]);
  });
  let disconnected = false;
  const repository = new Repository({
    mongoUri: 'mongodb://private-user:private-password@unavailable.invalid/app',
    nodeEnv: 'development',
    localStorePath,
    connectMongo: async () => {
      throw Object.assign(new Error('contains private connection details'), {
        name: 'MongoServerSelectionError',
        code: 'ENOTFOUND',
      });
    },
    disconnectMongo: async () => {
      disconnected = true;
    },
    isMongoConnected: () => false,
  });

  await assert.rejects(repository.init(), /MongoDB is configured but unavailable/);
  assert.equal(fs.existsSync(localStorePath), false);
  assert.equal(disconnected, true);
  assert.deepEqual(errors, [{ errorType: 'MongoServerSelectionError', errorCode: 'ENOTFOUND' }]);
});

test('production without MONGODB_URI refuses to initialize local JSON storage', async (t) => {
  const localStorePath = makeTempStore(t);
  const repository = new Repository({
    mongoUri: '',
    nodeEnv: 'production',
    localStorePath,
  });

  await assert.rejects(repository.init(), /MONGODB_URI is required in production/);
  assert.equal(fs.existsSync(localStorePath), false);
});

test('unconfigured development keeps the explicit local JSON fallback', async (t) => {
  const localStorePath = makeTempStore(t);
  t.mock.method(console, 'warn', () => undefined);
  const repository = new Repository({
    mongoUri: '',
    nodeEnv: 'development',
    localStorePath,
  });

  await repository.init();
  assert.equal(repository.getDatabaseMode(), 'local-store');
  assert.equal(repository.getPersistenceStatus().connected, false);
  assert.equal(fs.existsSync(localStorePath), true);
});

test('unreadable local JSON data is not overwritten', async (t) => {
  const localStorePath = makeTempStore(t);
  const original = '{invalid existing data';
  fs.writeFileSync(localStorePath, original, 'utf8');
  t.mock.method(console, 'warn', () => undefined);
  const repository = new Repository({
    mongoUri: '',
    nodeEnv: 'development',
    localStorePath,
  });

  await assert.rejects(repository.init(), /refusing to overwrite the existing data file/);
  assert.equal(fs.readFileSync(localStorePath, 'utf8'), original);
});

test('Mongo mode reports readiness, selected database name, and collection names', async (t) => {
  const localStorePath = makeTempStore(t);
  const repository = new Repository({
    mongoUri: 'mongodb://isolated-test-host/isolated-test-db',
    nodeEnv: 'test',
    localStorePath,
    connectMongo: async () => undefined,
    isMongoConnected: () => true,
    databaseName: () => 'isolated-test-db',
    seedMongoDefaults: async () => undefined,
  });

  await repository.init();
  assert.ok(UserModel.schema.path('passwordHistory'));
  assert.deepEqual(repository.getPersistenceStatus(), {
    mode: 'mongodb',
    connected: true,
    databaseName: 'isolated-test-db',
    collections: {
      users: UserModel.collection.name,
      downloads: DownloadModel.collection.name,
      downloadHistory: DownloadHistoryModel.collection.name,
    },
  });
  assert.equal(fs.existsSync(localStorePath), false);
});

test('Mongo-backed user and history operations retain actor links across repository reinitialization', async (t) => {
  const localStorePath = makeTempStore(t);
  const users = new Map<string, Record<string, unknown>>();
  const subscriptions = new Map<string, Record<string, unknown>>();
  const downloads: Record<string, unknown>[] = [];
  const histories: Record<string, unknown>[] = [];
  const restores: Array<() => void> = [];
  t.after(() => restores.reverse().forEach((restore) => restore()));
  t.mock.method(console, 'warn', () => undefined);

  for (const model of [PlanModel, SystemSettingsModel, AdvertisementModel]) {
    restores.push(stubMethod(model, 'countDocuments', async () => 1));
  }
  restores.push(
    stubMethod(UserModel, 'create', async (rawInput) => {
      const input = rawInput as Record<string, unknown>;
      const id = new mongoose.Types.ObjectId();
      const doc = {
        ...input,
        _id: id,
        status: 'active',
        planTier: 'free',
        dailyDownloadsUsed: 0,
        dailyResetDate: new Date().toISOString().slice(0, 10),
        totalDownloads: 0,
        lastLoginAt: null,
        avatarUrl: '',
        createdAt: new Date(),
      };
      users.set(String(input.email), doc);
      subscriptions.set(String(id), {
        _id: new mongoose.Types.ObjectId(),
        userId: id,
        tier: 'free',
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 86400000),
        cancelAtPeriodEnd: false,
      });
      return doc;
    })
  );
  restores.push(
    stubMethod(UserModel, 'findOne', (rawFilter) => {
      const filter = rawFilter as { email: string };
      return { lean: async () => users.get(filter.email) || null };
    })
  );
  restores.push(
    stubMethod(UserModel, 'findOneAndUpdate', (rawFilter, rawUpdate) => {
      const filter = rawFilter as Record<string, unknown>;
      const update = rawUpdate as {
        $set: Record<string, unknown>;
        $inc: { sessionVersion: number };
      };
      return {
        lean: async () => {
          const clauses = (filter.$and as Record<string, unknown>[] | undefined) || [];
          const matchesState = (candidate: Record<string, unknown>) =>
            clauses.every((clause) => {
              const alternatives = clause.$or as Record<string, unknown>[] | undefined;
              if (!alternatives) {
                return Object.entries(clause).every(
                  ([key, value]) => JSON.stringify(candidate[key]) === JSON.stringify(value)
                );
              }
              return alternatives.some((alternative) =>
                Object.entries(alternative).every(([key, value]) => {
                  if (typeof value !== 'object' || value === null || !('$exists' in value)) {
                    return JSON.stringify(candidate[key]) === JSON.stringify(value);
                  }
                  return ('$exists' in value && Boolean(value.$exists)) === (key in candidate);
                })
              );
            });
          const doc = [...users.values()].find(
            (candidate) =>
              String(candidate._id) === String(filter._id) &&
              (filter.resetPasswordTokenHash === undefined ||
                (candidate.resetPasswordTokenHash === filter.resetPasswordTokenHash &&
                  filter.resetPasswordExpiresAt &&
                  new Date(candidate.resetPasswordExpiresAt as string).getTime() >
                    (filter.resetPasswordExpiresAt as { $gt: Date }).$gt.getTime())) &&
              matchesState(candidate)
          );
          if (!doc) return null;
          Object.assign(doc, update.$set, {
            sessionVersion: Number(doc.sessionVersion || 0) + update.$inc.sessionVersion,
          });
          return doc;
        },
      };
    })
  );
  restores.push(
    stubMethod(UserModel, 'updateOne', async (rawFilter, rawUpdate) => {
      const filter = rawFilter as { _id: unknown; resetPasswordTokenHash: string };
      const update = rawUpdate as { $set: Record<string, unknown> };
      const doc = [...users.values()].find(
        (candidate) =>
          String(candidate._id) === String(filter._id) &&
          candidate.resetPasswordTokenHash === filter.resetPasswordTokenHash
      );
      if (!doc) return { modifiedCount: 0 };
      Object.assign(doc, update.$set);
      return { modifiedCount: 1 };
    })
  );
  restores.push(
    stubMethod(SubscriptionModel, 'findOne', (rawFilter) => {
      const filter = rawFilter as { userId: string };
      return { lean: async () => subscriptions.get(String(filter.userId)) || null };
    })
  );
  restores.push(
    stubMethod(DownloadModel, 'create', async (rawEntry) => {
      const entry = rawEntry as Record<string, unknown>;
      const doc = { ...entry, _id: new mongoose.Types.ObjectId() };
      downloads.push(doc);
      return doc;
    })
  );
  restores.push(
    stubMethod(DownloadHistoryModel, 'create', async (rawEntry) => {
      const entry = rawEntry as Record<string, unknown>;
      const doc = { ...entry, _id: new mongoose.Types.ObjectId(), createdAt: new Date() };
      histories.push(doc);
      return doc;
    })
  );
  const matchesFilter = (entry: Record<string, unknown>, filter: Record<string, unknown>) => {
    if (filter.userId && String(entry.userId) !== String(filter.userId)) return false;
    if (filter.visitorId && entry.visitorId !== filter.visitorId) return false;
    const idFilter = filter._id as { $in?: unknown[] } | undefined;
    if (idFilter?.$in) {
      if (!idFilter.$in.some((id) => String(id) === String(entry._id))) return false;
    } else if (filter._id && String(entry._id) !== String(filter._id)) {
      return false;
    }
    return true;
  };
  restores.push(
    stubMethod(DownloadHistoryModel, 'findOneAndDelete', (rawFilter) => {
      const filter = rawFilter as Record<string, unknown>;
      return {
        lean: async () => {
          const index = histories.findIndex((entry) => matchesFilter(entry, filter));
          if (index < 0) return null;
          return histories.splice(index, 1)[0];
        },
      };
    })
  );
  restores.push(
    stubMethod(DownloadHistoryModel, 'deleteMany', async (rawFilter) => {
      const filter = rawFilter as Record<string, unknown>;
      const before = histories.length;
      for (let index = histories.length - 1; index >= 0; index -= 1) {
        if (matchesFilter(histories[index], filter)) histories.splice(index, 1);
      }
      return { deletedCount: before - histories.length };
    })
  );
  restores.push(
    stubMethod(DownloadModel, 'deleteOne', async (rawFilter) => {
      const filter = rawFilter as Record<string, unknown>;
      const index = downloads.findIndex((entry) => matchesFilter(entry, filter));
      if (index < 0) return { deletedCount: 0 };
      downloads.splice(index, 1);
      return { deletedCount: 1 };
    })
  );
  restores.push(
    stubMethod(DownloadModel, 'deleteMany', async (rawFilter) => {
      const filter = rawFilter as Record<string, unknown>;
      const before = downloads.length;
      for (let index = downloads.length - 1; index >= 0; index -= 1) {
        if (matchesFilter(downloads[index], filter)) downloads.splice(index, 1);
      }
      return { deletedCount: before - downloads.length };
    })
  );
  restores.push(
    stubMethod(DownloadHistoryModel, 'find', (rawFilter) => {
      const filter = rawFilter as Record<string, unknown>;
      let selected = histories.filter((entry) => {
        if (filter.userId) return String(entry.userId) === String(filter.userId);
        if (filter.visitorId) return entry.visitorId === filter.visitorId;
        return true;
      });
      let offset = 0;
      let limit = selected.length;
      const query = {
        sort: () => query,
        select: () => query,
        skip: (value: number) => {
          offset = value;
          return query;
        },
        limit: (value: number) => {
          limit = value;
          return query;
        },
        lean: async () => selected.slice(offset, offset + limit),
      };
      selected = [...selected];
      return query;
    })
  );
  restores.push(
    stubMethod(DownloadHistoryModel, 'countDocuments', async (rawFilter) => {
      const filter = rawFilter as Record<string, unknown>;
      return histories.filter((entry) => {
        if (filter.userId) return String(entry.userId) === String(filter.userId);
        if (filter.visitorId) return entry.visitorId === filter.visitorId;
        return true;
      }).length;
    })
  );

  const createRepository = () =>
    new Repository({
      mongoUri: 'mongodb://isolated-test-host/isolated-test-db',
      nodeEnv: 'test',
      localStorePath,
      connectMongo: async () => undefined,
      isMongoConnected: () => true,
      databaseName: () => 'isolated-test-db',
      seedMongoDefaults: async () => undefined,
    });

  const firstRepository = createRepository();
  await firstRepository.init();
  const passwordHash = '$2b$12$test-hash-not-used-for-auth-unit-test';
  const user = await firstRepository.createUser({
    fullName: 'Test Account',
    email: 'TEST@example.test',
    passwordHash,
    emailVerified: true,
  });
  assert.equal((await firstRepository.findUserByEmail('test@example.test'))?.passwordHash, passwordHash);
  const resetUser = await firstRepository.createUser({
    fullName: 'Reset Test Account',
    email: 'reset@example.test',
    passwordHash: 'old-bcrypt-password-hash',
  });
  const resetUserDoc = users.get('reset@example.test')!;
  Object.assign(resetUserDoc, {
    resetPasswordTokenHash: 'stored-sha256-token-hash',
    resetPasswordExpiresAt: new Date(Date.now() + 60_000),
  });
  const resetState = {
    id: resetUser.id,
    sessionVersion: resetUser.sessionVersion,
    passwordHash: resetUser.passwordHash,
    passwordHistory: resetUser.passwordHistory,
  };
  const resetResult = await firstRepository.consumePasswordResetToken(
    'stored-sha256-token-hash',
    resetState,
    'new-bcrypt-password-hash'
  );
  assert.equal(resetResult?.id, resetUser.id);
  assert.equal(resetResult?.passwordHash, 'new-bcrypt-password-hash');
  assert.equal(resetResult?.sessionVersion, 1);
  assert.deepEqual(resetResult?.passwordHistory, ['old-bcrypt-password-hash']);
  assert.equal(resetResult?.resetPasswordTokenHash, null);
  assert.equal(
    await firstRepository.consumePasswordResetToken(
      'stored-sha256-token-hash',
      resetState,
      'another-password-hash'
    ),
    null
  );
  const passwordUpdateUser = await firstRepository.createUser({
    fullName: 'Password History Account',
    email: 'password-history@example.test',
    passwordHash: 'current-bcrypt-password-hash',
  });
  const updatedPasswordUser = await firstRepository.updatePasswordForUser(
    {
      id: passwordUpdateUser.id,
      sessionVersion: passwordUpdateUser.sessionVersion,
      passwordHash: passwordUpdateUser.passwordHash,
      passwordHistory: passwordUpdateUser.passwordHistory,
    },
    'replacement-bcrypt-password-hash'
  );
  assert.equal(updatedPasswordUser?.passwordHash, 'replacement-bcrypt-password-hash');
  assert.deepEqual(updatedPasswordUser?.passwordHistory, ['current-bcrypt-password-hash']);
  assert.equal(updatedPasswordUser?.sessionVersion, 1);
  assert.equal(
    await firstRepository.updatePasswordForUser(
      {
        id: passwordUpdateUser.id,
        sessionVersion: passwordUpdateUser.sessionVersion,
        passwordHash: passwordUpdateUser.passwordHash,
        passwordHistory: passwordUpdateUser.passwordHistory,
      },
      'stale-replacement-hash'
    ),
    null
  );
  assert.equal(updatedPasswordUser.passwordHash, 'replacement-bcrypt-password-hash');

  const commonHistory = {
    url: 'https://example.test/video',
    platform: 'Example',
    title: 'Test media',
    channelName: 'Test channel',
    thumbnailUrl: '',
    format: 'mp4' as const,
    quality: '720p',
    fileSizeBytes: 123,
  };
  await firstRepository.recordDownloadHistory({
    ...commonHistory,
    userId: user.id,
    visitorId: null,
    status: 'completed',
  });
  await firstRepository.recordDownloadHistory({
    ...commonHistory,
    userId: user.id,
    visitorId: null,
    status: 'failed',
  });
  await firstRepository.recordDownloadHistory({
    ...commonHistory,
    userId: null,
    visitorId: 'visitor-test-id',
    status: 'completed',
  });
  await firstRepository.recordDownloadHistory({
    ...commonHistory,
    userId: null,
    visitorId: 'visitor-test-id',
    status: 'cancelled',
  });
  assert.equal(downloads.length, 4);
  assert.equal(histories.length, 4);

  const restartedRepository = createRepository();
  await restartedRepository.init();
  const persistedPasswordUser = await restartedRepository.findUserByEmail('password-history@example.test');
  assert.equal(persistedPasswordUser?.passwordHash, 'replacement-bcrypt-password-hash');
  assert.deepEqual(persistedPasswordUser?.passwordHistory, ['current-bcrypt-password-hash']);
  const userHistory = await restartedRepository.listHistory({ userId: user.id });
  const visitorHistory = await restartedRepository.listHistory({ visitorId: 'visitor-test-id' });
  assert.equal(userHistory.total, 2);
  assert.equal(userHistory.items[0]?.title, 'Test media');
  assert.equal(histories[0]?.userId, user.id);
  assert.deepEqual(histories.map((entry) => entry.status), [
    'completed',
    'failed',
    'completed',
    'cancelled',
  ]);
  assert.equal(visitorHistory.total, 2);
  assert.deepEqual(
    histories.map(({ userId, visitorId }) => ({ userId, visitorId })),
    [
      { userId: user.id, visitorId: null },
      { userId: user.id, visitorId: null },
      { userId: null, visitorId: 'visitor-test-id' },
      { userId: null, visitorId: 'visitor-test-id' },
    ]
  );
  assert.equal(fs.existsSync(localStorePath), false);

  const singleRecordId = userHistory.items[0].id;
  assert.equal(await restartedRepository.deleteHistoryRecord(singleRecordId, { userId: user.id }), true);
  assert.equal(await restartedRepository.deleteHistoryRecord(visitorHistory.items[0].id, { userId: user.id }), false);
  assert.equal(await restartedRepository.deleteAllHistory({ userId: user.id }), 1);

  const afterDeletion = createRepository();
  await afterDeletion.init();
  assert.equal((await afterDeletion.listHistory({ userId: user.id })).total, 0);
  assert.equal((await afterDeletion.listHistory({ visitorId: 'visitor-test-id' })).total, 2);
  assert.equal(downloads.filter((entry) => String(entry.userId) === user.id).length, 0);
});

test('local history deletion is owner-scoped and remains deleted after repository reinitialization', async (t) => {
  const localStorePath = makeTempStore(t);
  const createLocalRepository = () =>
    new Repository({ mongoUri: '', nodeEnv: 'test', localStorePath });
  const repository = createLocalRepository();
  await repository.init();
  const owner = await repository.createUser({ fullName: 'Owner Account', email: 'owner@example.test' });
  const other = await repository.createUser({ fullName: 'Other Account', email: 'other@example.test' });
  const entry = {
    url: 'https://example.test/video',
    platform: 'Example',
    title: 'Private history',
    channelName: 'Example',
    thumbnailUrl: '',
    format: 'mp4' as const,
    quality: '720p',
    fileSizeBytes: 120,
    status: 'completed' as const,
  };
  await repository.recordDownloadHistory({ ...entry, userId: owner.id, visitorId: null });
  await repository.recordDownloadHistory({ ...entry, userId: owner.id, visitorId: null });
  await repository.recordDownloadHistory({ ...entry, userId: other.id, visitorId: null });
  await repository.recordDownloadHistory({ ...entry, userId: null, visitorId: 'visitor-owned-id' });

  const ownHistory = await repository.listHistory({ userId: owner.id });
  const otherHistory = await repository.listHistory({ userId: other.id });
  assert.equal(await repository.deleteHistoryRecord(ownHistory.items[0].id, { userId: other.id }), false);
  assert.equal(await repository.deleteHistoryRecord(ownHistory.items[0].id, { userId: owner.id }), true);
  assert.equal(await repository.deleteAllHistory({ userId: owner.id }), 1);

  const restarted = createLocalRepository();
  await restarted.init();
  assert.equal((await restarted.listHistory({ userId: owner.id })).total, 0);
  assert.equal((await restarted.listHistory({ userId: other.id })).total, otherHistory.total);
  assert.equal((await restarted.listHistory({ visitorId: 'visitor-owned-id' })).total, 1);
});
