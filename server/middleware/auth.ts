import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { ENV, getCookieOptions } from '../config/env';
import { repo, type Repository, type StoredUser } from '../services/repository';
import { computeRemainingQuota } from '../../shared/downloaderLogic';
import type { QuotaSummary } from '../../shared/types';

export const ANON_COOKIE_NAME = 'udp_anon';
export const ACCESS_COOKIE_NAME = 'udp_access';
export const REFRESH_COOKIE_NAME = 'udp_refresh';

export interface AuthenticatedRequest extends Request {
  authUser?: StoredUser | null;
  visitorId?: string;
  quota?: QuotaSummary;
}

function hashValue(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function signVisitorId(visitorId: string): string {
  const sig = crypto
    .createHmac('sha256', ENV.COOKIE_HMAC_SECRET)
    .update(visitorId)
    .digest('hex');
  return `${visitorId}.${sig}`;
}

function verifySignedVisitorId(rawCookie: string | undefined): string | null {
  if (!rawCookie || typeof rawCookie !== 'string') return null;
  const parts = rawCookie.split('.');
  if (parts.length !== 2) return null;
  const [visitorId, sig] = parts;
  if (!/^[a-f0-9]{24,48}$/i.test(visitorId) || !/^[a-f0-9]{64}$/i.test(sig)) {
    return null;
  }
  const expected = crypto
    .createHmac('sha256', ENV.COOKIE_HMAC_SECRET)
    .update(visitorId)
    .digest('hex');
  try {
    if (crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'))) {
      return visitorId;
    }
  } catch {
    return null;
  }
  return null;
}

export function signAccessToken(user: StoredUser): string {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      email: user.email,
      sessionVersion: user.sessionVersion || 0,
    },
    ENV.JWT_ACCESS_SECRET,
    { expiresIn: '15m' }
  );
}

export function signRefreshTokenRaw(): string {
  return crypto.randomBytes(40).toString('hex');
}

export function hashToken(raw: string): string {
  return hashValue(raw);
}

export function isSessionVersionCurrent(
  tokenVersion: number | undefined,
  userVersion: number | undefined
): boolean {
  return (tokenVersion ?? 0) === (userVersion ?? 0);
}

export async function issueAuthCookiesAndTokens(
  req: Request,
  res: Response,
  user: StoredUser,
  tokenRepository: Pick<Repository, 'saveRefreshToken'> = repo
): Promise<void> {
  const accessToken = signAccessToken(user);
  const rawRefresh = signRefreshTokenRaw();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await tokenRepository.saveRefreshToken({
    userId: user.id,
    sessionVersion: user.sessionVersion || 0,
    tokenHash: hashToken(rawRefresh),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    expiresAt,
  });

  res.cookie(ACCESS_COOKIE_NAME, accessToken, getCookieOptions(req, 15 * 60 * 1000));
  res.cookie(REFRESH_COOKIE_NAME, rawRefresh, getCookieOptions(req, 7 * 24 * 60 * 60 * 1000));
}

export function clearAuthCookies(req: Request, res: Response): void {
  const expiredOpts = getCookieOptions(req, 0);
  res.clearCookie(ACCESS_COOKIE_NAME, expiredOpts);
  res.clearCookie(REFRESH_COOKIE_NAME, expiredOpts);
}

export async function resolveActor(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const settings = await repo.getSettings();
    let user: StoredUser | null = null;

    // 1. Check Bearer header or HTTP-only Access cookie
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME];
    const token = bearerToken || cookieToken;

    if (token) {
      try {
        const decoded = jwt.verify(token, ENV.JWT_ACCESS_SECRET) as {
          sub?: string;
          sessionVersion?: number;
        };
        if (decoded?.sub) {
          const found = await repo.findUserById(decoded.sub);
          if (
            found &&
            found.status === 'active' &&
            isSessionVersionCurrent(decoded.sessionVersion, found.sessionVersion)
          ) {
            user = found;
          }
        }
      } catch {
        // Access token expired or invalid; try silent refresh cookie if present
        const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME];
        if (rawRefresh && typeof rawRefresh === 'string') {
          const storedRefresh = await repo.findValidRefreshToken(hashToken(rawRefresh));
          if (storedRefresh) {
            const found = await repo.findUserById(storedRefresh.userId);
            if (
              found &&
              found.status === 'active' &&
              isSessionVersionCurrent(storedRefresh.sessionVersion, found.sessionVersion)
            ) {
              user = found;
              const newAccess = signAccessToken(found);
              res.cookie(ACCESS_COOKIE_NAME, newAccess, getCookieOptions(req, 15 * 60 * 1000));
            }
          }
        }
      }
    }

    // 2. Ensure signed anonymous visitor cookie exists for guest quota tracking
    let visitorId = verifySignedVisitorId(req.cookies?.[ANON_COOKIE_NAME]);
    if (!visitorId) {
      visitorId = crypto.randomBytes(16).toString('hex');
      res.cookie(
        ANON_COOKIE_NAME,
        signVisitorId(visitorId),
        getCookieOptions(req, 365 * 24 * 60 * 60 * 1000)
      );
    }

    const uaHash = hashValue(String(req.headers['user-agent'] || 'unknown'));
    const ipHash = hashValue(String(req.ip || '0.0.0.0'));
    const visitor = await repo.getOrCreateVisitor(visitorId, uaHash, ipHash);

    req.authUser = user;
    req.visitorId = visitor.visitorId;

    if (user) {
      const plan = await repo.getPlanByTier(user.planTier);
      const effectiveLimit =
        user.planTier === 'free' ? settings.freeUserDailyLimit : plan.dailyDownloadLimit;
      const today = new Date().toISOString().slice(0, 10);
      const usedToday = user.dailyResetDate === today ? user.dailyDownloadsUsed : 0;
      const q = computeRemainingQuota(usedToday, effectiveLimit);
      req.quota = {
        isAuthenticated: true,
        ...q,
        planTier: user.planTier,
        maxAllowedQuality:
          user.planTier === 'free' ? settings.maxAllowedFreeQuality : plan.maxQuality,
        adFree: plan.adFree,
        reducedAds: plan.reducedAds,
        canBatchDownload: plan.batchDownloadEnabled,
      };
    } else {
      const q = computeRemainingQuota(visitor.usedDownloads, settings.anonymousDownloadLimit);
      req.quota = {
        isAuthenticated: false,
        ...q,
        planTier: 'anonymous',
        maxAllowedQuality: settings.maxAllowedGuestQuality,
        adFree: false,
        reducedAds: false,
        canBatchDownload: false,
      };
    }

    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (req.authUser.status === 'blocked') {
    res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
    return;
  }
  next();
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
}

export function verifyCsrfHeader(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  const hasCustomHeader = req.headers['x-requested-with'] === 'UniversalDownloaderPro';
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;

  if (hasCustomHeader) {
    next();
    return;
  }

  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }

  // Allow Bearer token API clients directly
  if (req.headers.authorization?.startsWith('Bearer ')) {
    next();
    return;
  }

  res.status(403).json({ error: 'CSRF validation failed.' });
}
