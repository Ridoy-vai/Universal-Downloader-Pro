import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ENV, getCookieOptions } from '../config/env';
import { authEmailService, type AuthEmailService } from '../services/authEmail';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  clearAuthCookies,
  hashToken,
  issueAuthCookiesAndTokens,
  REFRESH_COOKIE_NAME,
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth';
import { forgotPasswordLimiter, resetPasswordLimiter } from '../middleware/rateLimits';
import { repo, type PasswordState, type Repository, type StoredUser } from '../services/repository';
import { getPasswordPolicyErrors } from '../../shared/passwordPolicy';
import { createNewPasswordHash } from '../utils/passwordCredentials';

const router = Router();
const GOOGLE_STATE_COOKIE_NAME = 'udp_google_oauth_state';

const passwordSchema = z
  .string()
  .max(128, 'Password must be no more than 128 characters.')
  .superRefine((password, context) => {
    for (const message of getPasswordPolicyErrors(password)) {
      context.addIssue({ code: 'custom', message });
    }
  });

function getPasswordState(user: StoredUser): PasswordState {
  return {
    id: user.id,
    sessionVersion: user.sessionVersion || 0,
    passwordHash: user.passwordHash,
    passwordHistory: user.passwordHistory || [],
  };
}

function signGoogleState(state: string): string {
  const sig = crypto.createHmac('sha256', ENV.COOKIE_HMAC_SECRET).update(state).digest('hex');
  return `${state}.${sig}`;
}

function verifyGoogleState(rawCookie: string | undefined, returnedState: unknown): string | null {
  if (!rawCookie || typeof returnedState !== 'string') return null;
  const parts = rawCookie.split('.');
  if (parts.length !== 2) return null;
  const [state, sig] = parts;
  if (!/^[a-f0-9]{32}$/.test(state) || !/^[a-f0-9]{64}$/.test(sig)) return null;
  const expected = crypto.createHmac('sha256', ENV.COOKIE_HMAC_SECRET).update(state).digest('hex');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'))) return null;
  } catch {
    return null;
  }
  if (returnedState.length !== state.length) return null;
  return crypto.timingSafeEqual(Buffer.from(state), Buffer.from(returnedState)) ? state : null;
}

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
    email: z.string().trim().email('Enter a valid email address'),
    password: passwordSchema,
    confirmPassword: z.string(),
    acceptTerms: z.literal(true, {
      message: 'You must accept the Terms of Service and Privacy Policy',
    }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const bootstrapAdminSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  password: passwordSchema,
});

type RegistrationRepository = Pick<
  Repository,
  'findUserByEmail' | 'createUser' | 'linkVisitorToUser' | 'toPublicUser' | 'getSettings'
>;
type LoginRepository = Pick<
  Repository,
  | 'findUserByEmail'
  | 'updateUser'
  | 'linkVisitorToUser'
  | 'toPublicUser'
  | 'getSettings'
  | 'getPlanByTier'
>;
type PasswordResetRepository = Pick<
  Repository,
  | 'findUserByEmail'
  | 'findUserByResetTokenHash'
  | 'updateUser'
  | 'consumePasswordResetToken'
  | 'clearPasswordResetToken'
  | 'revokeAllUserTokens'
>;
type PasswordChangeRepository = Pick<Repository, 'updatePasswordForUser' | 'revokeAllUserTokens'>;
type RefreshRepository = Pick<
  Repository,
  'findValidRefreshToken' | 'findUserById' | 'revokeRefreshToken' | 'getSettings' | 'getPlanByTier' | 'toPublicUser'
>;

function isDuplicateEmailError(err: unknown): boolean {
  if (!err || typeof err !== 'object' || !('code' in err) || err.code !== 11000) {
    return false;
  }
  if (!('keyPattern' in err) || !err.keyPattern || typeof err.keyPattern !== 'object') {
    return false;
  }
  return 'email' in err.keyPattern;
}

export function createRegistrationHandler(
  repository: RegistrationRepository = repo,
  issueTokens: typeof issueAuthCookiesAndTokens = issueAuthCookiesAndTokens
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data' });
      return;
    }

    const { fullName, email, password } = parsed.data;
    const existing = await repository.findUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const hashResult = await createNewPasswordHash(password);
    if (!hashResult.ok) {
      res.status(400).json({ error: hashResult.error });
      return;
    }
    const rawVerifyToken = crypto.randomBytes(24).toString('hex');
    let user: StoredUser;
    try {
      user = await repository.createUser({
        fullName,
        email,
        passwordHash: hashResult.passwordHash,
        role: 'user',
        emailVerified: false,
        emailVerifyTokenHash: hashToken(rawVerifyToken),
      });
    } catch (err) {
      if (isDuplicateEmailError(err)) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      throw err;
    }

    if (req.visitorId) {
      await repository.linkVisitorToUser(req.visitorId, user.id);
    }

    await issueTokens(req, res, user);
    const settings = await repository.getSettings();

    res.status(201).json({
      user: repository.toPublicUser(user, settings.freeUserDailyLimit),
      verifyPreviewUrl: `/verify-email?token=${rawVerifyToken}`,
    });
  };
}

export function createLoginHandler(
  repository: LoginRepository = repo,
  issueTokens: typeof issueAuthCookiesAndTokens = issueAuthCookiesAndTokens
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login credentials' });
      return;
    }

    const user = await repository.findUserByEmail(parsed.data.email);
    if (!user || !user.passwordHash) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (user.status === 'blocked') {
      res.status(403).json({ error: 'This account has been suspended by an administrator.' });
      return;
    }

    await repository.updateUser(user.id, { lastLoginAt: new Date().toISOString() });
    if (req.visitorId) {
      await repository.linkVisitorToUser(req.visitorId, user.id);
    }

    await issueTokens(req, res, user);
    const settings = await repository.getSettings();
    const plan = await repository.getPlanByTier(user.planTier);
    const dailyLimit =
      user.planTier === 'free' ? settings.freeUserDailyLimit : plan.dailyDownloadLimit;

    res.json({
      user: repository.toPublicUser(user, dailyLimit),
    });
  };
}

router.get('/me', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const settings = await repo.getSettings();
  const hasAdmin = await repo.hasAnyAdmin();
  const googleOAuthConfigured = Boolean(ENV.GOOGLE_CLIENT_ID && ENV.GOOGLE_CLIENT_SECRET);

  if (!req.authUser) {
    res.json({
      authenticated: false,
      user: null,
      quota: req.quota,
      hasAdmin,
      googleOAuthConfigured,
      cookieConsentRequired: settings.cookieConsentRequired,
    });
    return;
  }

  const plan = await repo.getPlanByTier(req.authUser.planTier);
  const dailyLimit =
    req.authUser.planTier === 'free' ? settings.freeUserDailyLimit : plan.dailyDownloadLimit;

  res.json({
    authenticated: true,
    user: repo.toPublicUser(req.authUser, dailyLimit),
    quota: req.quota,
    hasAdmin,
    googleOAuthConfigured,
    cookieConsentRequired: settings.cookieConsentRequired,
  });
}));

router.post('/register', asyncHandler(createRegistrationHandler()));

router.post('/login', asyncHandler(createLoginHandler()));

router.post('/bootstrap-admin', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const alreadyHasAdmin = await repo.hasAnyAdmin();
  if (alreadyHasAdmin) {
    res.status(403).json({ error: 'An administrator account has already been claimed.' });
    return;
  }

  const parsed = bootstrapAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid admin details' });
    return;
  }

  const existing = await repo.findUserByEmail(parsed.data.email);
  if (existing) {
    res.status(409).json({ error: 'Email already registered. Please sign in or use a fresh admin email.' });
    return;
  }

  const hashResult = await createNewPasswordHash(parsed.data.password);
  if (!hashResult.ok) {
    res.status(400).json({ error: hashResult.error });
    return;
  }
  const admin = await repo.createUser({
    fullName: parsed.data.fullName,
    email: parsed.data.email,
    passwordHash: hashResult.passwordHash,
    role: 'admin',
    emailVerified: true,
  });

  await issueAuthCookiesAndTokens(req, res, admin);
  const settings = await repo.getSettings();

  res.status(201).json({
    user: repo.toPublicUser(admin, settings.freeUserDailyLimit),
  });
}));

export function createLogoutHandler(
  repository: Pick<Repository, 'revokeRefreshToken'> = repo
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME];
    if (rawRefresh && typeof rawRefresh === 'string') {
      await repository.revokeRefreshToken(hashToken(rawRefresh));
    }
    clearAuthCookies(req, res);
    res.json({ ok: true });
  };
}

router.post('/logout', asyncHandler(createLogoutHandler()));

router.post('/logout-all', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  await repo.revokeAllUserTokens(req.authUser!.id);
  clearAuthCookies(req, res);
  res.json({ ok: true });
}));

export function createRefreshHandler(
  repository: RefreshRepository = repo,
  issueTokens: typeof issueAuthCookiesAndTokens = issueAuthCookiesAndTokens
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!rawRefresh || typeof rawRefresh !== 'string') {
      res.status(401).json({ error: 'No refresh token provided.' });
      return;
    }

    const stored = await repository.findValidRefreshToken(hashToken(rawRefresh));
    if (!stored) {
      clearAuthCookies(req, res);
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    const user = await repository.findUserById(stored.userId);
    if (
      !user ||
      user.status === 'blocked' ||
      (stored.sessionVersion || 0) !== (user.sessionVersion || 0)
    ) {
      clearAuthCookies(req, res);
      res.status(401).json({ error: 'Account unavailable.' });
      return;
    }

    await repository.revokeRefreshToken(stored.tokenHash);
    await issueTokens(req, res, user);
    const settings = await repository.getSettings();
    const plan = await repository.getPlanByTier(user.planTier);
    const dailyLimit =
      user.planTier === 'free' ? settings.freeUserDailyLimit : plan.dailyDownloadLimit;

    res.json({
      user: repository.toPublicUser(user, dailyLimit),
    });
  };
}

router.post('/refresh', asyncHandler(createRefreshHandler()));

export function createForgotPasswordHandler(
  repository: PasswordResetRepository = repo,
  emailService: AuthEmailService = authEmailService
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = z.object({ email: z.string().trim().email() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }

    const user = await repository.findUserByEmail(parsed.data.email);
    if (user && emailService.isConfigured()) {
      const rawToken = `r1_${crypto.randomBytes(32).toString('base64url')}`;
      const tokenHash = hashToken(rawToken);
      await repository.updateUser(user.id, {
        resetPasswordTokenHash: tokenHash,
        resetPasswordExpiresAt: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
      });

      const resetUrl = new URL('/reset-password', `${(ENV.FRONTEND_URL || ENV.APP_URL).replace(/\/$/, '')}/`);
      resetUrl.hash = `token=${encodeURIComponent(rawToken)}`;
      void Promise.resolve()
        .then(() => emailService.sendPasswordReset(user.email, resetUrl.toString()))
        .catch(async () => {
          try {
            await repository.clearPasswordResetToken(user.id, tokenHash);
          } catch {
            console.error('[Auth] Failed to invalidate an undelivered password reset token.');
          }
          console.error('[Auth] Password reset email delivery failed.');
        });
    }

    res.json({
      message: emailService.isConfigured()
        ? 'If an account exists for this email, a password reset email will be sent.'
        : 'Password reset email is not configured. If an account exists, instructions will be sent when email delivery is enabled.',
    });
  };
}

export function createResetPasswordHandler(
  repository: PasswordResetRepository = repo,
  emailService: AuthEmailService = authEmailService
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = z
      .object({
        token: z.string().regex(/^r1_[A-Za-z0-9_-]{43}$/),
        password: passwordSchema,
        confirmPassword: z.string(),
      })
      .refine((data) => data.password === data.confirmPassword, {
        message: 'Passwords do not match',
        path: ['confirmPassword'],
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset request' });
      return;
    }

    const tokenHash = hashToken(parsed.data.token);
    const userWithToken = await repository.findUserByResetTokenHash(tokenHash);
    if (!userWithToken) {
      res.status(400).json({ error: 'Reset link is invalid or has expired.' });
      return;
    }
    const passwordState = getPasswordState(userWithToken);
    const hashResult = await createNewPasswordHash(
      parsed.data.password,
      passwordState.passwordHash,
      passwordState.passwordHistory
    );
    if (!hashResult.ok) {
      res.status(400).json({ error: hashResult.error });
      return;
    }
    const user = await repository.consumePasswordResetToken(
      tokenHash,
      passwordState,
      hashResult.passwordHash
    );
    if (!user) {
      res.status(400).json({ error: 'Reset link is invalid or has expired.' });
      return;
    }

    await repository.revokeAllUserTokens(user.id);
    clearAuthCookies(req, res);
    if (emailService.isConfigured()) {
      try {
        await emailService.sendPasswordChanged(user.email);
      } catch {
        console.error('[Auth] Password changed, but notification email delivery failed.');
      }
    }

    res.json({ ok: true, message: 'Password updated. You can now sign in.' });
  };
}

router.post('/forgot-password', forgotPasswordLimiter, asyncHandler(createForgotPasswordHandler()));

router.post('/reset-password', resetPasswordLimiter, asyncHandler(createResetPasswordHandler()));

router.post('/verify-email', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!token) {
    res.status(400).json({ error: 'Verification token is required.' });
    return;
  }
  const user = await repo.findUserByVerifyTokenHash(hashToken(token));
  if (!user) {
    res.status(400).json({ error: 'Verification token is invalid or already used.' });
    return;
  }
  await repo.updateUser(user.id, {
    emailVerified: true,
    emailVerifyTokenHash: null,
  });
  res.json({ ok: true, message: 'Email verified successfully.' });
}));

router.post('/resend-verification', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const rawToken = crypto.randomBytes(24).toString('hex');
  await repo.updateUser(req.authUser!.id, {
    emailVerifyTokenHash: hashToken(rawToken),
  });
  res.json({
    ok: true,
    verifyPreviewUrl: `/verify-email?token=${rawToken}`,
  });
}));

router.patch('/profile', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    fullName: z.string().trim().min(2).max(100),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
    return;
  }
  const updated = await repo.updateUser(req.authUser!.id, { fullName: parsed.data.fullName });
  const settings = await repo.getSettings();
  const plan = await repo.getPlanByTier(updated!.planTier);
  const dailyLimit =
    updated!.planTier === 'free' ? settings.freeUserDailyLimit : plan.dailyDownloadLimit;

  res.json({ user: repo.toPublicUser(updated!, dailyLimit) });
}));

export function createChangePasswordHandler(
  repository: PasswordChangeRepository = repo,
  issueTokens: typeof issueAuthCookiesAndTokens = issueAuthCookiesAndTokens
) {
  return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const schema = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: passwordSchema,
        confirmPassword: z.string(),
      })
      .refine((d) => d.newPassword === d.confirmPassword, {
        message: 'New passwords do not match',
        path: ['confirmPassword'],
      });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password input' });
      return;
    }

    const user = req.authUser!;
    if (user.passwordHash) {
      const ok = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
      if (!ok) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
    }
    const passwordState = getPasswordState(user);
    const hashResult = await createNewPasswordHash(
      parsed.data.newPassword,
      passwordState.passwordHash,
      passwordState.passwordHistory
    );
    if (!hashResult.ok) {
      res.status(400).json({ error: hashResult.error });
      return;
    }
    const updatedUser = await repository.updatePasswordForUser(
      passwordState,
      hashResult.passwordHash
    );
    if (!updatedUser) {
      res.status(409).json({ error: 'Password was changed concurrently. Please try again.' });
      return;
    }
    await repository.revokeAllUserTokens(updatedUser.id);
    await issueTokens(req, res, updatedUser);

    res.json({ ok: true, message: 'Password updated and other sessions signed out.' });
  };
}

router.post('/change-password', requireAuth, asyncHandler(createChangePasswordHandler()));

router.delete('/account', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  await repo.deleteUser(req.authUser!.id);
  clearAuthCookies(req, res);
  res.json({ ok: true });
}));

// Google OAuth 2.0 routes (active when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are configured)
router.get('/google', (req, res) => {
  const frontendBase = ENV.FRONTEND_URL ? ENV.FRONTEND_URL.replace(/\/$/, '') : '';
  if (!ENV.GOOGLE_CLIENT_ID || !ENV.GOOGLE_CLIENT_SECRET) {
    res.redirect(`${frontendBase}/login?error=google_oauth_unconfigured`);
    return;
  }
  const redirectUri = `${ENV.APP_URL.replace(/\/$/, '')}/api/auth/google/callback`;
  const state = crypto.randomBytes(16).toString('hex');
  res.cookie(GOOGLE_STATE_COOKIE_NAME, signGoogleState(state), getCookieOptions(req, 10 * 60 * 1000));
  const params = new URLSearchParams({
    client_id: ENV.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

router.get('/google/callback', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const frontendBase = ENV.FRONTEND_URL ? ENV.FRONTEND_URL.replace(/\/$/, '') : '';
  if (!ENV.GOOGLE_CLIENT_ID || !ENV.GOOGLE_CLIENT_SECRET) {
    res.redirect(`${frontendBase}/login?error=google_oauth_unconfigured`);
    return;
  }
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const validState = verifyGoogleState(
    req.cookies?.[GOOGLE_STATE_COOKIE_NAME],
    req.query.state
  );
  res.clearCookie(GOOGLE_STATE_COOKIE_NAME, getCookieOptions(req, 0));
  if (!validState) {
    res.redirect(`${frontendBase}/login?error=google_oauth_invalid_state`);
    return;
  }
  if (!code) {
    res.redirect(`${frontendBase}/login?error=google_oauth_denied`);
    return;
  }

  try {
    const redirectUri = `${ENV.APP_URL.replace(/\/$/, '')}/api/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: ENV.GOOGLE_CLIENT_ID,
        client_secret: ENV.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      res.redirect(`${frontendBase}/login?error=google_token_failed`);
      return;
    }

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = (await profileRes.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };
    if (!profile.email) {
      res.redirect(`${frontendBase}/login?error=google_email_missing`);
      return;
    }

    let user = await repo.findUserByEmail(profile.email);
    if (!user) {
      user = await repo.createUser({
        fullName: profile.name || profile.email.split('@')[0],
        email: profile.email,
        googleId: profile.sub,
        emailVerified: true,
      });
    } else if (!user.googleId && profile.sub) {
      await repo.updateUser(user.id, { googleId: profile.sub, emailVerified: true });
    }

    if (user.status === 'blocked') {
      res.redirect(`${frontendBase}/login?error=account_blocked`);
      return;
    }

    if (req.visitorId) {
      await repo.linkVisitorToUser(req.visitorId, user.id);
    }

    await issueAuthCookiesAndTokens(req, res, user);
    res.redirect(`${frontendBase}/dashboard`);
  } catch {
    res.redirect(`${frontendBase}/login?error=google_oauth_error`);
  }
}));

export default router;
