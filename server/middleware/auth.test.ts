import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { test } from 'node:test';
import { ENV } from '../config/env';
import { repo, type StoredRefreshToken, type StoredUser } from '../services/repository';
import {
  isSessionVersionCurrent,
  REFRESH_COOKIE_NAME,
  resolveActor,
  type AuthenticatedRequest,
} from './auth';
import type { Request, Response } from 'express';

test('password reset session version invalidates older access and refresh tokens', () => {
  assert.equal(isSessionVersionCurrent(undefined, 0), true);
  assert.equal(isSessionVersionCurrent(0, 0), true);
  assert.equal(isSessionVersionCurrent(0, 1), false);
  assert.equal(isSessionVersionCurrent(1, 1), true);
});

test('an expired access token is restored from a valid refresh cookie', async (t) => {
  const user: StoredUser = {
    id: 'expired-access-user',
    fullName: 'Expired Access',
    email: 'expired-access@example.test',
    passwordHistory: [],
    sessionVersion: 2,
    role: 'user',
    status: 'active',
    emailVerified: true,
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
  const refreshToken: StoredRefreshToken = {
    id: 'valid-refresh',
    userId: user.id,
    sessionVersion: user.sessionVersion,
    tokenHash: 'stored-refresh-hash',
    revoked: false,
    userAgent: '',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  t.mock.method(repo, 'getSettings', async () => ({
    anonymousDownloadLimit: 3,
    freeUserDailyLimit: 10,
    maxConcurrentDownloads: 3,
    maxAllowedGuestQuality: '1080p',
    maxAllowedFreeQuality: '1080p',
    adsEnabled: true,
    adModeOverride: 'environment',
    adsenseAutoAdsEnabled: false,
    adPlacements: {
      home_top: true,
      home_sidebar: true,
      home_middle: true,
      home_bottom: true,
      privacy_bottom: true,
      terms_bottom: true,
    },
    paymentGatewayConfigured: false,
    cookieConsentRequired: true,
  }));
  t.mock.method(repo, 'findValidRefreshToken', async () => refreshToken);
  t.mock.method(repo, 'findUserById', async () => user);
  t.mock.method(repo, 'getOrCreateVisitor', async () => ({
    visitorId: '0123456789abcdef01234567',
    usedDownloads: 0,
    userAgentHash: '',
    lastIpHash: '',
    linkedUserId: null,
    lastDownloadAt: null,
    createdAt: new Date().toISOString(),
  }));
  t.mock.method(repo, 'getPlanByTier', async () => ({
    id: 'free',
    tier: 'free',
    name: 'Free',
    tagline: '',
    monthlyPriceUsd: 0,
    dailyDownloadLimit: 10,
    maxQuality: '1080p',
    maxConcurrentDownloads: 3,
    batchDownloadEnabled: false,
    playlistDownloadEnabled: false,
    adFree: false,
    reducedAds: false,
    priorityQueue: false,
    features: [],
    active: true,
  }));

  const expiredAccess = jwt.sign(
    { sub: user.id, sessionVersion: user.sessionVersion },
    ENV.JWT_ACCESS_SECRET,
    { expiresIn: -1 }
  );
  const req = {
    headers: {
      authorization: `Bearer ${expiredAccess}`,
      'user-agent': 'test browser',
    },
    cookies: { [REFRESH_COOKIE_NAME]: 'raw-refresh-cookie' },
    ip: '127.0.0.1',
  } as unknown as AuthenticatedRequest;
  const issuedCookies: string[] = [];
  const res = {
    cookie(name: string) {
      issuedCookies.push(name);
      return this;
    },
  } as unknown as Response;

  await new Promise<void>((resolve, reject) => {
    void resolveActor(req as Request & AuthenticatedRequest, res, (error?: unknown) => {
      if (error) reject(error);
      else resolve();
    });
  });

  assert.equal(req.authUser?.id, user.id);
  assert.ok(issuedCookies.includes('udp_access'));
});
