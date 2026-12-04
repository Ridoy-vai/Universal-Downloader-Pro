import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { asyncHandler } from '../middleware/asyncHandler';
import type { AuthEmailService } from '../services/authEmail';
import {
  ACCESS_COOKIE_NAME,
  hashToken,
  issueAuthCookiesAndTokens,
  REFRESH_COOKIE_NAME,
} from '../middleware/auth';
import {
  repo,
  type Repository,
  type StoredRefreshToken,
  type StoredUser,
} from '../services/repository';
import {
  createChangePasswordHandler,
  createForgotPasswordHandler,
  createLoginHandler,
  createLogoutHandler,
  createRegistrationHandler,
  createRefreshHandler,
  createResetPasswordHandler,
} from './auth';
import type { AuthenticatedRequest } from '../middleware/auth';
import { forgotPasswordLimiter, resetPasswordLimiter } from '../middleware/rateLimits';

type AuthTestRepository = Pick<
  Repository,
  | 'findUserByEmail'
  | 'findUserByResetTokenHash'
  | 'createUser'
  | 'updateUser'
  | 'updatePasswordForUser'
  | 'linkVisitorToUser'
  | 'toPublicUser'
  | 'getSettings'
  | 'getPlanByTier'
  | 'consumePasswordResetToken'
  | 'clearPasswordResetToken'
  | 'revokeAllUserTokens'
  | 'findUserById'
  | 'saveRefreshToken'
  | 'findValidRefreshToken'
  | 'revokeRefreshToken'
>;

function createMemoryMongoRepository(): {
  repository: AuthTestRepository;
  users: Map<string, StoredUser>;
  revokedUsers: Set<string>;
  refreshTokens: Map<string, StoredRefreshToken>;
} {
  const users = new Map<string, StoredUser>();
  const revokedUsers = new Set<string>();
  const refreshTokens = new Map<string, StoredRefreshToken>();
  let nextId = 0;
  const repository: AuthTestRepository = {
    async findUserByEmail(email) {
      return users.get(email.trim().toLowerCase()) || null;
    },
    async findUserById(id) {
      return [...users.values()].find((user) => user.id === id) || null;
    },
    async createUser(input) {
      const email = input.email.trim().toLowerCase();
      if (users.has(email)) {
        throw Object.assign(new Error('duplicate key'), {
          code: 11000,
          keyPattern: { email: 1 },
        });
      }
      const user: StoredUser = {
        id: `test-user-${++nextId}`,
        fullName: input.fullName.trim(),
        email,
        passwordHash: input.passwordHash,
        passwordHistory: [],
        googleId: input.googleId,
        sessionVersion: 0,
        role: input.role || 'user',
        status: 'active',
        emailVerified: Boolean(input.emailVerified),
        emailVerifyTokenHash: input.emailVerifyTokenHash || null,
        resetPasswordTokenHash: null,
        resetPasswordExpiresAt: null,
        planTier: 'free',
        dailyDownloadsUsed: 0,
        dailyResetDate: new Date().toISOString().slice(0, 10),
        totalDownloads: 0,
        lastLoginAt: null,
        avatarUrl: '',
        createdAt: new Date().toISOString(),
      };
      users.set(email, user);
      return user;
    },
    async updateUser(id, patch) {
      const user = [...users.values()].find((item) => item.id === id);
      if (!user) return null;
      Object.assign(user, patch);
      return user;
    },
    async findUserByResetTokenHash(hash) {
      const now = Date.now();
      return [...users.values()].find(
        (candidate) =>
          candidate.resetPasswordTokenHash === hash &&
          candidate.resetPasswordExpiresAt &&
          new Date(candidate.resetPasswordExpiresAt).getTime() > now
      ) || null;
    },
    async updatePasswordForUser(state, passwordHash) {
      const user = [...users.values()].find((candidate) => candidate.id === state.id);
      if (
        !user ||
        (user.sessionVersion || 0) !== state.sessionVersion ||
        user.passwordHash !== state.passwordHash ||
        JSON.stringify(user.passwordHistory || []) !== JSON.stringify(state.passwordHistory)
      ) return null;
      user.passwordHistory = [...state.passwordHistory, ...(state.passwordHash ? [state.passwordHash] : [])];
      user.passwordHash = passwordHash;
      user.sessionVersion = (user.sessionVersion || 0) + 1;
      return user;
    },
    async consumePasswordResetToken(hash, state, passwordHash) {
      const user = [...users.values()].find(
        (candidate) =>
          candidate.resetPasswordTokenHash === hash &&
          candidate.resetPasswordExpiresAt &&
          new Date(candidate.resetPasswordExpiresAt).getTime() > Date.now() &&
          candidate.id === state.id &&
          (candidate.sessionVersion || 0) === state.sessionVersion &&
          candidate.passwordHash === state.passwordHash &&
          JSON.stringify(candidate.passwordHistory || []) === JSON.stringify(state.passwordHistory)
      );
      if (!user) return null;
      user.passwordHistory = [...state.passwordHistory, ...(state.passwordHash ? [state.passwordHash] : [])];
      user.passwordHash = passwordHash;
      user.resetPasswordTokenHash = null;
      user.resetPasswordExpiresAt = null;
      user.sessionVersion += 1;
      return user;
    },
    async clearPasswordResetToken(id, hash) {
      const user = [...users.values()].find((item) => item.id === id);
      if (user?.resetPasswordTokenHash === hash) {
        user.resetPasswordTokenHash = null;
        user.resetPasswordExpiresAt = null;
      }
    },
    async revokeAllUserTokens(userId) {
      revokedUsers.add(userId);
      for (const token of refreshTokens.values()) {
        if (token.userId === userId) token.revoked = true;
      }
    },
    async saveRefreshToken(input) {
      refreshTokens.set(input.tokenHash, {
        id: `test-refresh-${refreshTokens.size + 1}`,
        ...input,
        expiresAt: input.expiresAt.toISOString(),
        revoked: false,
      });
    },
    async findValidRefreshToken(tokenHash) {
      const token = refreshTokens.get(tokenHash);
      return token && !token.revoked && new Date(token.expiresAt).getTime() > Date.now()
        ? token
        : null;
    },
    async revokeRefreshToken(tokenHash) {
      const token = refreshTokens.get(tokenHash);
      if (token) token.revoked = true;
    },
    async linkVisitorToUser() {},
    toPublicUser(user, dailyLimit) {
      return repo.toPublicUser(user, dailyLimit);
    },
    async getSettings() {
      return repo.getSettings();
    },
    async getPlanByTier(tier) {
      return repo.getPlanByTier(tier);
    },
  };
  return { repository, users, revokedUsers, refreshTokens };
}

async function startAuthServer(
  repository: AuthTestRepository,
  t: TestContext,
  emailService: AuthEmailService = {
    isConfigured: () => false,
    async sendPasswordReset() {},
    async sendPasswordChanged() {},
  },
  authenticatedUser?: StoredUser,
  issueTokens: typeof issueAuthCookiesAndTokens = async () => {}
): Promise<string> {
  forgotPasswordLimiter.resetKey('127.0.0.1');
  resetPasswordLimiter.resetKey('127.0.0.1');
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.post('/register', asyncHandler(createRegistrationHandler(repository, issueTokens)));
  app.post('/login', asyncHandler(createLoginHandler(repository, issueTokens)));
  app.post('/refresh', asyncHandler(createRefreshHandler(repository, issueTokens)));
  app.post('/logout', asyncHandler(createLogoutHandler(repository)));
  app.post('/forgot-password', forgotPasswordLimiter, asyncHandler(createForgotPasswordHandler(repository, emailService)));
  app.post('/reset-password', resetPasswordLimiter, asyncHandler(createResetPasswordHandler(repository, emailService)));
  if (authenticatedUser) {
    app.post(
      '/change-password',
      (req, _res, next) => {
        (req as AuthenticatedRequest).authUser = authenticatedUser;
        next();
      },
      asyncHandler(createChangePasswordHandler(repository, issueTokens))
    );
  }
  app.use((
    _err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    res.status(500).json({ error: 'Internal server error.' });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      })
  );
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

test('registration stores a bcrypt hash and login verifies the stored user', async (t) => {
  const { repository, users } = createMemoryMongoRepository();
  const baseUrl = await startAuthServer(repository, t);
  const registration = await fetch(`${baseUrl}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Persistent Test',
      email: 'PERSIST@example.test',
      password: 'Correct1! battery',
      confirmPassword: 'Correct1! battery',
      acceptTerms: true,
    }),
  });

  test('existing accounts with legacy passwords can still log in without new-password policy checks', async (t) => {
    const { repository } = createMemoryMongoRepository();
    await repository.createUser({
      fullName: 'Legacy Login',
      email: 'legacy@example.test',
      passwordHash: await bcrypt.hash('legacy-pass', 12),
    });
    const baseUrl = await startAuthServer(repository, t);
    const response = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'legacy@example.test', password: 'legacy-pass' }),
    });
    assert.equal(response.status, 200);
  });

  test('registration rejects passwords missing required policy rules', async (t) => {
    const { repository } = createMemoryMongoRepository();
    const baseUrl = await startAuthServer(repository, t);
    const response = await fetch(`${baseUrl}/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Weak Password',
        email: 'weak@example.test',
        password: 'abcdef',
        confirmPassword: 'abcdef',
        acceptTerms: true,
      }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /uppercase/i);
  });

  assert.equal(registration.status, 201);
  const storedUser = users.get('persist@example.test');
  assert.ok(storedUser?.passwordHash);
  assert.notEqual(storedUser.passwordHash, 'Correct1! battery');
  assert.equal(await bcrypt.compare('Correct1! battery', storedUser.passwordHash), true);

  const login = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'persist@example.test',
      password: 'Correct1! battery',
    }),
  });
  assert.equal(login.status, 200);
  assert.equal('accessToken' in await login.json(), false);
  assert.ok(storedUser.lastLoginAt);
});

function getSetCookie(response: Response, cookieName: string): string {
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${cookieName}=`));
  assert.ok(cookie, `Expected a ${cookieName} Set-Cookie header`);
  return cookie;
}

function getCookiePair(setCookie: string): string {
  return setCookie.split(';', 1)[0];
}

test('login session survives browser and server restart simulation and rotates refresh cookies', async (t) => {
  const store = createMemoryMongoRepository();
  const passwordHash = await bcrypt.hash('Correct1! battery', 12);
  await store.repository.createUser({
    fullName: 'Persistent Session',
    email: 'session@example.test',
    passwordHash,
  });
  const issueTokens = (req: Parameters<typeof issueAuthCookiesAndTokens>[0], res: Parameters<typeof issueAuthCookiesAndTokens>[1], user: StoredUser) =>
    issueAuthCookiesAndTokens(req, res, user, store.repository);
  const loginServer = await startAuthServer(store.repository, t, undefined, undefined, issueTokens);
  const login = await fetch(`${loginServer}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'session@example.test', password: 'Correct1! battery' }),
  });
  assert.equal(login.status, 200);

  const accessCookie = getSetCookie(login, ACCESS_COOKIE_NAME);
  const refreshCookie = getSetCookie(login, REFRESH_COOKIE_NAME);
  assert.match(accessCookie, /HttpOnly/i);
  assert.match(accessCookie, /Max-Age=900/i);
  assert.match(refreshCookie, /HttpOnly/i);
  assert.match(refreshCookie, /Max-Age=604800/i);
  assert.match(refreshCookie, /Expires=/i);
  assert.match(refreshCookie, /Path=\//i);
  assert.match(refreshCookie, /SameSite=Lax/i);
  assert.doesNotMatch(refreshCookie, /;\s*(Secure|Domain)=?/i);

  const oldRefresh = getCookiePair(refreshCookie).slice(`${REFRESH_COOKIE_NAME}=`.length);
  const oldHash = hashToken(oldRefresh);

  // A new server instance receives only the persistent refresh cookie after browser restart.
  const restartedServer = await startAuthServer(store.repository, t, undefined, undefined, issueTokens);
  const refreshed = await fetch(`${restartedServer}/refresh`, {
    method: 'POST',
    headers: { cookie: getCookiePair(refreshCookie) },
  });
  assert.equal(refreshed.status, 200);
  assert.equal('accessToken' in await refreshed.json(), false);
  assert.equal(store.refreshTokens.get(oldHash)?.revoked, true);

  const rotatedCookie = getSetCookie(refreshed, REFRESH_COOKIE_NAME);
  const rotatedRefresh = getCookiePair(rotatedCookie).slice(`${REFRESH_COOKIE_NAME}=`.length);
  assert.notEqual(rotatedRefresh, oldRefresh);
  assert.equal(store.refreshTokens.get(hashToken(rotatedRefresh))?.revoked, false);
  assert.ok(getSetCookie(refreshed, ACCESS_COOKIE_NAME));
});

test('expired refresh sessions are rejected and logout revokes valid sessions', async (t) => {
  const store = createMemoryMongoRepository();
  const user = await store.repository.createUser({
    fullName: 'Expired Session',
    email: 'expired@example.test',
  });
  const expiredRawToken = 'expired-refresh-token';
  await store.repository.saveRefreshToken({
    userId: user.id,
    sessionVersion: user.sessionVersion,
    tokenHash: hashToken(expiredRawToken),
    userAgent: '',
    expiresAt: new Date(Date.now() - 1000),
  });
  const server = await startAuthServer(store.repository, t);

  const expired = await fetch(`${server}/refresh`, {
    method: 'POST',
    headers: { cookie: `${REFRESH_COOKIE_NAME}=${expiredRawToken}` },
  });
  assert.equal(expired.status, 401);
  assert.ok(expired.headers.getSetCookie().some((cookie) =>
    cookie.startsWith(`${REFRESH_COOKIE_NAME}=`)
  ));

  const validRawToken = 'logout-refresh-token';
  await store.repository.saveRefreshToken({
    userId: user.id,
    sessionVersion: user.sessionVersion,
    tokenHash: hashToken(validRawToken),
    userAgent: '',
    expiresAt: new Date(Date.now() + 60_000),
  });
  const logout = await fetch(`${server}/logout`, {
    method: 'POST',
    headers: { cookie: `${REFRESH_COOKIE_NAME}=${validRawToken}` },
  });
  assert.equal(logout.status, 200);
  assert.equal(store.refreshTokens.get(hashToken(validRawToken))?.revoked, true);
  assert.ok(logout.headers.getSetCookie().some((cookie) =>
    cookie.startsWith(`${REFRESH_COOKIE_NAME}=`)
  ));
});

test('registration rejects duplicate email including a unique-index race', async (t) => {
  const store = createMemoryMongoRepository();
  const baseUrl = await startAuthServer(store.repository, t);
  const payload = {
    fullName: 'Duplicate Test',
    email: 'duplicate@example.test',
    password: 'Correct1! battery',
    confirmPassword: 'Correct1! battery',
    acceptTerms: true,
  };
  const first = await fetch(`${baseUrl}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const duplicate = await fetch(`${baseUrl}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.equal(first.status, 201);
  assert.equal(duplicate.status, 409);

  const raceRepository: AuthTestRepository = {
    ...store.repository,
    async findUserByEmail() {
      return null;
    },
    async createUser() {
      throw Object.assign(new Error('duplicate key'), {
        code: 11000,
        keyPattern: { email: 1 },
      });
    },
  };
  const raceBaseUrl = await startAuthServer(raceRepository, t);
  const raced = await fetch(`${raceBaseUrl}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, email: 'raced@example.test' }),
  });
  assert.equal(raced.status, 409);
});

test('registration returns a server error rather than success when persistence fails', async (t) => {
  const store = createMemoryMongoRepository();
  const failingRepository: AuthTestRepository = {
    ...store.repository,
    async createUser() {
      throw Object.assign(new Error('private database details'), {
        name: 'MongoServerError',
        code: 91,
      });
    },
  };
  const baseUrl = await startAuthServer(failingRepository, t);
  const response = await fetch(`${baseUrl}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Failure Test',
      email: 'failure@example.test',
      password: 'Correct1! battery',
      confirmPassword: 'Correct1! battery',
      acceptTerms: true,
    }),
  });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: 'Internal server error.' });
});

test('password reset emails only the stored address and returns no reset token', async (t) => {
  const store = createMemoryMongoRepository();
  await store.repository.createUser({
    fullName: 'Reset Owner',
    email: 'owner@example.test',
    passwordHash: await bcrypt.hash('old password phrase', 12),
    emailVerified: false,
  });
  const delivered: Array<{ to: string; url: string }> = [];
  const emailService: AuthEmailService = {
    isConfigured: () => true,
    async sendPasswordReset(to, url) {
      delivered.push({ to, url });
    },
    async sendPasswordChanged() {},
  };
  const baseUrl = await startAuthServer(store.repository, t, emailService);
  const response = await fetch(`${baseUrl}/forgot-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'owner@example.test',
      recipient: 'attacker@example.test',
    }),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const body = await response.json() as { message: string; resetToken?: string; resetPreviewUrl?: string };
  const user = store.users.get('owner@example.test')!;
  const token = new URLSearchParams(new URL(delivered[0].url).hash.slice(1)).get('token')!;

  assert.equal(response.status, 200);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].to, user.email);
  assert.match(token, /^r1_[A-Za-z0-9_-]{43}$/);
  assert.ok(token);
  assert.equal(body.resetToken, undefined);
  assert.equal(body.resetPreviewUrl, undefined);
  assert.equal(JSON.stringify(body).includes(token), false);
  assert.equal(user.resetPasswordTokenHash, hashToken(token));
  assert.notEqual(user.resetPasswordTokenHash, token);
  const expiry = Date.parse(user.resetPasswordExpiresAt!);
  assert.ok(expiry > Date.now());
  assert.ok(expiry <= Date.now() + 21 * 60 * 1000);
});

test('password reset requests do not reveal whether the account exists', async (t) => {
  const store = createMemoryMongoRepository();
  await store.repository.createUser({
    fullName: 'Known Account',
    email: 'known@example.test',
  });
  const emailService: AuthEmailService = {
    isConfigured: () => true,
    async sendPasswordReset() {},
    async sendPasswordChanged() {},
  };
  const baseUrl = await startAuthServer(store.repository, t, emailService);
  const request = (email: string) => fetch(`${baseUrl}/forgot-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });

  const known = await request('known@example.test');
  const missing = await request('missing@example.test');
  assert.equal(known.status, missing.status);
  assert.deepEqual(await known.json(), await missing.json());
});

test('password reset consumes an unexpired token once, rehashes password, and invalidates sessions', async (t) => {
  const store = createMemoryMongoRepository();
  const oldHash = await bcrypt.hash('old password phrase', 12);
  const user = await store.repository.createUser({
    fullName: 'Reset Owner',
    email: 'owner@example.test',
    passwordHash: oldHash,
  });
  const activeRefreshToken = 'active-refresh-before-reset';
  await store.repository.saveRefreshToken({
    userId: user.id,
    sessionVersion: user.sessionVersion,
    tokenHash: hashToken(activeRefreshToken),
    userAgent: '',
    expiresAt: new Date(Date.now() + 60_000),
  });
  const rawToken = `r1_${'A'.repeat(43)}`;
  await store.repository.updateUser(user.id, {
    resetPasswordTokenHash: hashToken(rawToken),
    resetPasswordExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const notified: string[] = [];
  const emailService: AuthEmailService = {
    isConfigured: () => true,
    async sendPasswordReset() {},
    async sendPasswordChanged(to) {
      notified.push(to);
    },
  };
  const baseUrl = await startAuthServer(store.repository, t, emailService);
  const reset = () => fetch(`${baseUrl}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: rawToken,
      password: 'A strong password1!',
      confirmPassword: 'A strong password1!',
    }),
  });

  const response = await reset();
  assert.equal(response.status, 200);
  assert.equal((await bcrypt.compare('A strong password1!', user.passwordHash!)), true);
  assert.notEqual(user.passwordHash, oldHash);
  assert.equal(user.resetPasswordTokenHash, null);
  assert.equal(user.sessionVersion, 1);
  assert.deepEqual(user.passwordHistory, [oldHash]);
  assert.equal(store.revokedUsers.has(user.id), true);
  assert.equal(store.refreshTokens.get(hashToken(activeRefreshToken))?.revoked, true);
  assert.deepEqual(notified, [user.email]);
  assert.equal((await reset()).status, 400);
});

test('reset and change password reject reuse and successful change persists old hashes', async (t) => {
  const store = createMemoryMongoRepository();
  const oldPassword = 'OldPass1!';
  const user = await store.repository.createUser({
    fullName: 'Password Reuse',
    email: 'reuse@example.test',
    passwordHash: await bcrypt.hash(oldPassword, 12),
  });
  const olderPassword = 'OlderPass3#';
  const reusedPreviousPassword = 'Previously1!';
  const olderHash = await bcrypt.hash(olderPassword, 12);
  const previousHash = await bcrypt.hash(reusedPreviousPassword, 12);
  user.passwordHistory = [olderHash, previousHash];
  const rawToken = `r1_${'F'.repeat(43)}`;
  await store.repository.updateUser(user.id, {
    resetPasswordTokenHash: hashToken(rawToken),
    resetPasswordExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const baseUrl = await startAuthServer(store.repository, t, undefined, user);
  const reset = await fetch(`${baseUrl}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: rawToken,
      password: reusedPreviousPassword,
      confirmPassword: reusedPreviousPassword,
    }),
  });
  assert.equal(reset.status, 400);
  assert.match((await reset.json()).error, /reuse/i);

  for (const reusedPassword of [oldPassword, reusedPreviousPassword, olderPassword]) {
    const reuseAttempt = await fetch(`${baseUrl}/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        currentPassword: oldPassword,
        newPassword: reusedPassword,
        confirmPassword: reusedPassword,
      }),
    });
    assert.equal(reuseAttempt.status, 400);
    assert.match((await reuseAttempt.json()).error, /reuse/i);
    assert.equal(await bcrypt.compare(oldPassword, user.passwordHash!), true);
    assert.equal(user.passwordHistory.length, 2);
  }

  const changedPassword = 'Changed2@';
  const change = await fetch(`${baseUrl}/change-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      currentPassword: oldPassword,
      newPassword: changedPassword,
      confirmPassword: changedPassword,
    }),
  });
  assert.equal(change.status, 200);
  assert.equal(await bcrypt.compare(changedPassword, user.passwordHash!), true);
  assert.equal(await bcrypt.compare(oldPassword, user.passwordHistory[2]), true);
  assert.ok(user.passwordHistory.includes(olderHash));
  assert.ok(user.passwordHistory.includes(previousHash));
  assert.equal(user.sessionVersion, 1);
  assert.equal(store.revokedUsers.has(user.id), true);
});

test('change-password rejects invalid policy cases without modifying password or history', async (t) => {
  const store = createMemoryMongoRepository();
  const currentPassword = 'CurrentPass1!';
  const user = await store.repository.createUser({
    fullName: 'Policy Validation',
    email: 'policy-change@example.test',
    passwordHash: await bcrypt.hash(currentPassword, 12),
  });
  const oldHash = user.passwordHash;
  const baseUrl = await startAuthServer(store.repository, t, undefined, user);

  for (const invalidPassword of ['abc12', 'abcdef@', 'ABCDEF1@']) {
    const response = await fetch(`${baseUrl}/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        currentPassword,
        newPassword: invalidPassword,
        confirmPassword: invalidPassword,
      }),
    });
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).error, 'string');
    assert.equal(user.passwordHash, oldHash);
    assert.deepEqual(user.passwordHistory, []);
  }

  const validPassword = 'Abc12@';
  const validResponse = await fetch(`${baseUrl}/change-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      currentPassword,
      newPassword: validPassword,
      confirmPassword: validPassword,
    }),
  });
  assert.equal(validResponse.status, 200);
  assert.equal(await bcrypt.compare(validPassword, user.passwordHash!), true);
});

test('password reset rejects expired tokens, weak passwords, and unconfigured email without leaking tokens', async (t) => {
  const store = createMemoryMongoRepository();
  const user = await store.repository.createUser({
    fullName: 'Expired Token',
    email: 'expired@example.test',
    passwordHash: await bcrypt.hash('old password phrase', 12),
  });
  const expiredToken = `r1_${'B'.repeat(43)}`;
  await store.repository.updateUser(user.id, {
    resetPasswordTokenHash: hashToken(expiredToken),
    resetPasswordExpiresAt: new Date(Date.now() - 1_000).toISOString(),
  });
  const baseUrl = await startAuthServer(store.repository, t);
  const expired = await fetch(`${baseUrl}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: expiredToken,
      password: 'A strong password1!',
      confirmPassword: 'A strong password1!',
    }),
  });
  assert.equal(expired.status, 400);

  const legacyToken = 'C'.repeat(48);
  await store.repository.updateUser(user.id, {
    resetPasswordTokenHash: hashToken(legacyToken),
    resetPasswordExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const legacy = await fetch(`${baseUrl}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: legacyToken,
      password: 'A strong password1!',
      confirmPassword: 'A strong password1!',
    }),
  });
  assert.equal(legacy.status, 400);

  const weakToken = `r1_${'D'.repeat(43)}`;
  await store.repository.updateUser(user.id, {
    resetPasswordTokenHash: hashToken(weakToken),
    resetPasswordExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const weak = await fetch(`${baseUrl}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: weakToken,
      password: 'short',
      confirmPassword: 'short',
    }),
  });
  assert.equal(weak.status, 400);
  const originalPasswordHash = user.passwordHash;
  for (const invalidPassword of ['abc12', 'abcdef@', 'ABCDEF1@']) {
    const invalid = await fetch(`${baseUrl}/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: weakToken,
        password: invalidPassword,
        confirmPassword: invalidPassword,
      }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(user.passwordHash, originalPasswordHash);
    assert.deepEqual(user.passwordHistory, []);
  }
  const tooLong = await fetch(`${baseUrl}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: weakToken,
      password: `Aa1!${'a'.repeat(69)}`,
      confirmPassword: `Aa1!${'a'.repeat(69)}`,
    }),
  });
  assert.equal(tooLong.status, 400);

  const forgot = await fetch(`${baseUrl}/forgot-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: user.email }),
  });
  const body = await forgot.json() as { message: string; resetPreviewUrl?: string };
  assert.equal(forgot.status, 200);
  assert.match(body.message, /not configured/i);
  assert.equal(body.resetPreviewUrl, undefined);
  assert.equal(user.resetPasswordTokenHash, hashToken(weakToken));
});

test('password reset delivery failure invalidates the stored token and keeps a generic response', async (t) => {
  const store = createMemoryMongoRepository();
  const user = await store.repository.createUser({
    fullName: 'Mail Failure',
    email: 'mail-failure@example.test',
  });
  t.mock.method(console, 'error', () => undefined);
  const emailService: AuthEmailService = {
    isConfigured: () => true,
    async sendPasswordReset() {
      throw new Error('provider response contains private data');
    },
    async sendPasswordChanged() {},
  };
  const baseUrl = await startAuthServer(store.repository, t, emailService);
  const response = await fetch(`${baseUrl}/forgot-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: user.email }),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(response.status, 200);
  assert.match((await response.json()).message, /If an account exists/);
  assert.equal(user.resetPasswordTokenHash, null);
});

test('password reset remains successful if the password-change notification cannot be delivered', async (t) => {
  const store = createMemoryMongoRepository();
  const user = await store.repository.createUser({
    fullName: 'Notification Failure',
    email: 'notification-failure@example.test',
    passwordHash: await bcrypt.hash('old password phrase', 12),
  });
  const rawToken = `r1_${'E'.repeat(43)}`;
  await store.repository.updateUser(user.id, {
    resetPasswordTokenHash: hashToken(rawToken),
    resetPasswordExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  t.mock.method(console, 'error', () => undefined);
  const emailService: AuthEmailService = {
    isConfigured: () => true,
    async sendPasswordReset() {},
    async sendPasswordChanged() {
      throw new Error('provider response contains private data');
    },
  };
  const baseUrl = await startAuthServer(store.repository, t, emailService);
  const response = await fetch(`${baseUrl}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: rawToken,
      password: 'A strong password1!',
      confirmPassword: 'A strong password1!',
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(await bcrypt.compare('A strong password1!', user.passwordHash!), true);
  assert.equal(user.sessionVersion, 1);
});

test('forgot-password and reset-password routes enforce dedicated rate limits', async (t) => {
  forgotPasswordLimiter.resetKey('127.0.0.1');
  resetPasswordLimiter.resetKey('127.0.0.1');
  t.after(() => {
    forgotPasswordLimiter.resetKey('127.0.0.1');
    resetPasswordLimiter.resetKey('127.0.0.1');
  });
  const store = createMemoryMongoRepository();
  const baseUrl = await startAuthServer(store.repository, t);
  const post = (path: string, payload: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });

  const resetResponses = await Promise.all(
    Array.from({ length: 11 }, () =>
      post('/reset-password', {
        token: `r1_${'C'.repeat(43)}`,
        password: 'A strong password1!',
        confirmPassword: 'A strong password1!',
      })
    )
  );
  assert.equal(resetResponses.filter((response) => response.status === 429).length, 1);

  const forgotResponses = await Promise.all(
    Array.from({ length: 6 }, () => post('/forgot-password', { email: 'missing@example.test' }))
  );
  assert.equal(forgotResponses.filter((response) => response.status === 429).length, 1);
});
