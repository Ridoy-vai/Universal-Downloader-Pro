import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { ENV } from '../config/env';
import {
  AdAnalyticsModel,
  AdvertisementModel,
  AnonymousVisitorModel,
  DownloadHistoryModel,
  DownloadJobModel,
  DownloadModel,
  PlanModel,
  RefreshTokenModel,
  SubscriptionModel,
  SystemSettingsModel,
  UserModel,
} from '../models/mongooseModels';
import { resolveEngineMode, resolveQueueMode } from '../config/capabilities';
import type {
  AdPlacement,
  AdType,
  AdminOverviewStats,
  AdvertisementDTO,
  DeploymentMode,
  DownloadHistoryDTO,
  DownloadJobDTO,
  DownloadStatus,
  EngineMode,
  MediaFormat,
  PlanDTO,
  PlanTier,
  PublicUser,
  QueueMode,
  SystemSettingsDTO,
  UserRole,
  UserStatus,
  VideoQuality,
} from '../../shared/types';

export interface StoredUser {
  id: string;
  fullName: string;
  email: string;
  passwordHash?: string;
  passwordHistory: string[];
  googleId?: string;
  sessionVersion: number;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  emailVerifyTokenHash?: string | null;
  resetPasswordTokenHash?: string | null;
  resetPasswordExpiresAt?: string | null;
  planTier: PlanTier;
  dailyDownloadsUsed: number;
  dailyResetDate: string;
  totalDownloads: number;
  lastLoginAt?: string | null;
  avatarUrl?: string;
  createdAt: string;
}

export interface StoredVisitor {
  id: string;
  visitorId: string;
  usedDownloads: number;
  userAgentHash: string;
  lastIpHash: string;
  linkedUserId: string | null;
  lastDownloadAt: string | null;
  createdAt: string;
}

export interface StoredJob extends DownloadJobDTO {
  userId: string | null;
  visitorId: string | null;
  filePath: string | null;
  quotaCounted: boolean;
  expiresAt: string;
}

export interface StoredHistory extends DownloadHistoryDTO {
  userId: string | null;
  visitorId: string | null;
}

export interface StoredSubscription {
  id: string;
  userId: string;
  tier: PlanTier;
  status: 'active' | 'canceled' | 'past_due' | 'pending_gateway';
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
}

export interface StoredRefreshToken {
  id: string;
  userId: string;
  sessionVersion: number;
  tokenHash: string;
  revoked: boolean;
  userAgent: string;
  expiresAt: string;
}

export type PasswordState = Pick<
  StoredUser,
  'id' | 'sessionVersion' | 'passwordHash' | 'passwordHistory'
>;

export type HistoryOwner = { userId: string } | { visitorId: string };

function historyOwnerMatches(
  entry: Pick<StoredHistory, 'userId' | 'visitorId'>,
  owner: HistoryOwner
): boolean {
  return 'userId' in owner ? entry.userId === owner.userId : entry.visitorId === owner.visitorId;
}

function mongoHistoryOwnerFilter(owner: HistoryOwner): Record<string, unknown> | null {
  if ('userId' in owner) {
    if (!mongoose.Types.ObjectId.isValid(owner.userId)) return null;
    return { userId: new mongoose.Types.ObjectId(owner.userId) };
  }
  return owner.visitorId ? { visitorId: owner.visitorId } : null;
}

function passwordStateFilter(state: PasswordState): Record<string, unknown> {
  const clauses: Record<string, unknown>[] = [];
  const version = state.sessionVersion || 0;
  clauses.push(
    version === 0
      ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] }
      : { sessionVersion: version }
  );
  clauses.push(
    state.passwordHash
      ? { passwordHash: state.passwordHash }
      : { $or: [{ passwordHash: null }, { passwordHash: { $exists: false } }] }
  );
  clauses.push(
    state.passwordHistory.length > 0
      ? { passwordHistory: state.passwordHistory }
      : { $or: [{ passwordHistory: [] }, { passwordHistory: { $exists: false } }] }
  );
  return { $and: clauses };
}

function passwordStateMatches(user: StoredUser, state: PasswordState): boolean {
  const history = user.passwordHistory || [];
  return (
    (user.sessionVersion || 0) === state.sessionVersion &&
    user.passwordHash === state.passwordHash &&
    history.length === state.passwordHistory.length &&
    history.every((hash, index) => hash === state.passwordHistory[index])
  );
}

interface LocalDbSchema {
  users: StoredUser[];
  visitors: StoredVisitor[];
  downloads: StoredHistory[];
  jobs: StoredJob[];
  histories: StoredHistory[];
  plans: PlanDTO[];
  subscriptions: StoredSubscription[];
  ads: AdvertisementDTO[];
  adAnalytics: Array<{
    id: string;
    adId: string;
    placement: string;
    eventType: 'impression' | 'click';
    userId: string | null;
    visitorId: string | null;
    dateKey: string;
    createdAt: string;
  }>;
  settings: SystemSettingsDTO;
  refreshTokens: StoredRefreshToken[];
}

const DEFAULT_SETTINGS: SystemSettingsDTO = {
  anonymousDownloadLimit: 3,
  freeUserDailyLimit: 15,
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
};

function normalizeAdPlacements(
  value?: Partial<SystemSettingsDTO['adPlacements']>
): SystemSettingsDTO['adPlacements'] {
  return {
    home_top: value?.home_top ?? DEFAULT_SETTINGS.adPlacements.home_top,
    home_sidebar: value?.home_sidebar ?? DEFAULT_SETTINGS.adPlacements.home_sidebar,
    home_middle: value?.home_middle ?? DEFAULT_SETTINGS.adPlacements.home_middle,
    home_bottom: value?.home_bottom ?? DEFAULT_SETTINGS.adPlacements.home_bottom,
    privacy_bottom: value?.privacy_bottom ?? DEFAULT_SETTINGS.adPlacements.privacy_bottom,
    terms_bottom: value?.terms_bottom ?? DEFAULT_SETTINGS.adPlacements.terms_bottom,
  };
}

const DEFAULT_PLANS: Omit<PlanDTO, 'id'>[] = [
  {
    tier: 'free',
    name: 'Free',
    tagline: 'For occasional personal media saves',
    monthlyPriceUsd: 0,
    dailyDownloadLimit: 15,
    maxQuality: '1080p',
    maxConcurrentDownloads: 2,
    batchDownloadEnabled: false,
    playlistDownloadEnabled: true,
    adFree: false,
    reducedAds: false,
    priorityQueue: false,
    features: [
      '15 daily downloads',
      'Up to 1080p Full HD MP4 & 320kbps MP3',
      '2 concurrent background jobs',
      'Download history retention',
      'Standard queue with advertisements',
    ],
    active: true,
  },
  {
    tier: 'premium',
    name: 'Premium',
    tagline: 'For regular creators and researchers',
    monthlyPriceUsd: 12,
    dailyDownloadLimit: 150,
    maxQuality: '2160p',
    maxConcurrentDownloads: 5,
    batchDownloadEnabled: true,
    playlistDownloadEnabled: true,
    adFree: false,
    reducedAds: true,
    priorityQueue: true,
    features: [
      '150 daily downloads',
      'Up to 2160p 4K resolution',
      '5 concurrent downloads + batch queue',
      'Priority worker processing',
      'Reduced advertisement placements',
    ],
    active: true,
  },
  {
    tier: 'pro',
    name: 'Pro',
    tagline: 'For studios, archivists, and high-volume teams',
    monthlyPriceUsd: 29,
    dailyDownloadLimit: 1000,
    maxQuality: 'best',
    maxConcurrentDownloads: 10,
    batchDownloadEnabled: true,
    playlistDownloadEnabled: true,
    adFree: true,
    reducedAds: true,
    priorityQueue: true,
    features: [
      '1,000 daily downloads',
      'Best available source quality (4K / 8K)',
      '10 concurrent downloads + full playlists',
      'Priority extraction queue',
      'Completely ad-free workspace',
    ],
    active: true,
  },
];

function newId(): string {
  return crypto.randomBytes(12).toString('hex');
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function isDuplicateKeyError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && err.code === 11000);
}

export function safeDatabaseErrorDetails(
  err: unknown
): { errorType: string; errorCode?: string | number } {
  if (!err || typeof err !== 'object') {
    return { errorType: 'UnknownError' };
  }
  const details: { errorType: string; errorCode?: string | number } = {
    errorType: 'name' in err && typeof err.name === 'string' ? err.name : 'DatabaseError',
  };
  if (
    'code' in err &&
    (typeof err.code === 'string' || typeof err.code === 'number')
  ) {
    details.errorCode = err.code;
  }
  return details;
}

export interface RepositoryOptions {
  mongoUri?: string;
  nodeEnv?: string;
  localStorePath?: string;
  connectMongo?: (uri: string) => Promise<unknown>;
  disconnectMongo?: () => Promise<unknown>;
  isMongoConnected?: () => boolean;
  databaseName?: () => string | null;
  seedMongoDefaults?: () => Promise<void>;
}

export class Repository {
  private useMongo = false;
  private initialized = false;
  private readonly mongoUri: string;
  private readonly nodeEnv: string;
  private readonly localStorePath: string;
  private readonly connectMongo: (uri: string) => Promise<unknown>;
  private readonly disconnectMongo: () => Promise<unknown>;
  private readonly isMongoConnected: () => boolean;
  private readonly databaseName: () => string | null;
  private readonly seedMongoDefaultsOnInit: () => Promise<void>;
  private db: LocalDbSchema = {
    users: [],
    visitors: [],
    downloads: [],
    jobs: [],
    histories: [],
    plans: DEFAULT_PLANS.map((p, idx) => ({ ...p, id: `plan-${idx + 1}` })),
    subscriptions: [],
    ads: [],
    adAnalytics: [],
    settings: { ...DEFAULT_SETTINGS },
    refreshTokens: [],
  };

  constructor(options: RepositoryOptions = {}) {
    this.mongoUri = options.mongoUri ?? ENV.MONGODB_URI;
    this.nodeEnv = options.nodeEnv ?? ENV.NODE_ENV;
    this.localStorePath =
      options.localStorePath ?? path.join(ENV.DATA_DIR, 'store.json');
    this.connectMongo =
      options.connectMongo ??
      (async (uri) => {
        await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      });
    this.disconnectMongo = options.disconnectMongo ?? (() => mongoose.disconnect());
    this.isMongoConnected =
      options.isMongoConnected ?? (() => mongoose.connection.readyState === 1);
    this.databaseName =
      options.databaseName ?? (() => mongoose.connection.name || null);
    this.seedMongoDefaultsOnInit =
      options.seedMongoDefaults ?? (() => this.seedMongoDefaults());
  }

  async init(): Promise<void> {
    if (this.initialized) return;

    if (this.mongoUri) {
      try {
        await this.connectMongo(this.mongoUri);
        if (!this.isMongoConnected()) {
          throw new Error('MongoDB connection did not reach the ready state.');
        }
        this.useMongo = true;
        await this.seedMongoDefaultsOnInit();
        this.initialized = true;
        return;
      } catch (err) {
        this.useMongo = false;
        const errorDetails = safeDatabaseErrorDetails(err);
        console.error(
          '[DB] MongoDB initialization failed; local JSON fallback is disabled.',
          errorDetails
        );
        await this.disconnectMongo().catch(() => undefined);
        throw new Error(
          'MongoDB is configured but unavailable; startup was aborted. Check MONGODB_URI and Atlas network/access settings.'
        );
      }
    }

    if (this.nodeEnv === 'production') {
      throw new Error(
        'MONGODB_URI is required in production; refusing to start with local JSON storage.'
      );
    }

    console.warn(
      '[DB] MONGODB_URI is not configured; using the local JSON store for development only.'
    );
    const dataDir = path.dirname(this.localStorePath);
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(this.localStorePath)) {
      try {
        const raw = fs.readFileSync(this.localStorePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<LocalDbSchema>;
        this.db = {
          users: parsed.users || [],
          visitors: parsed.visitors || [],
          downloads: parsed.downloads || [],
          jobs: parsed.jobs || [],
          histories: parsed.histories || [],
          plans: parsed.plans && parsed.plans.length > 0 ? parsed.plans : this.db.plans,
          subscriptions: parsed.subscriptions || [],
          ads: parsed.ads && parsed.ads.length > 0 ? parsed.ads : this.db.ads,
          adAnalytics: parsed.adAnalytics || [],
          settings: parsed.settings ? { ...DEFAULT_SETTINGS, ...parsed.settings } : { ...DEFAULT_SETTINGS },
          refreshTokens: parsed.refreshTokens || [],
        };
      } catch {
        throw new Error(
          'The local JSON store is unreadable; refusing to overwrite the existing data file.'
        );
      }
    } else {
      this.saveLocal();
    }
    this.initialized = true;
  }

  getDatabaseMode(): 'mongodb' | 'local-store' {
    return this.useMongo ? 'mongodb' : 'local-store';
  }

  getPersistenceStatus(): {
    mode: 'mongodb' | 'local-store';
    connected: boolean;
    databaseName: string | null;
    collections: { users: string; downloads: string; downloadHistory: string } | null;
  } {
    const connected = this.useMongo && this.isMongoConnected();
    return {
      mode: this.getDatabaseMode(),
      connected,
      databaseName: connected ? this.databaseName() : null,
      collections: connected
        ? {
            users: UserModel.collection.name,
            downloads: DownloadModel.collection.name,
            downloadHistory: DownloadHistoryModel.collection.name,
          }
        : null,
    };
  }

  private saveLocal(): void {
    if (this.useMongo) return;
    fs.mkdirSync(path.dirname(this.localStorePath), { recursive: true });
    const tempPath = `${this.localStorePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(this.db, null, 2), 'utf-8');
    fs.renameSync(tempPath, this.localStorePath);
  }

  private async seedMongoDefaults(): Promise<void> {
    const planCount = await PlanModel.countDocuments();
    if (planCount === 0) {
      await PlanModel.insertMany(DEFAULT_PLANS);
    }
    const settingsCount = await SystemSettingsModel.countDocuments({ singletonKey: 'global' });
    if (settingsCount === 0) {
      await SystemSettingsModel.create({ singletonKey: 'global', ...DEFAULT_SETTINGS });
    }
  }

  private mapMongoUser(doc: any): StoredUser {
    return {
      id: String(doc._id),
      fullName: doc.fullName,
      email: doc.email,
      passwordHash: doc.passwordHash || undefined,
      passwordHistory: Array.isArray(doc.passwordHistory)
        ? doc.passwordHistory.filter((hash: unknown): hash is string => typeof hash === 'string')
        : [],
      googleId: doc.googleId || undefined,
      sessionVersion: doc.sessionVersion || 0,
      role: doc.role,
      status: doc.status,
      emailVerified: Boolean(doc.emailVerified),
      emailVerifyTokenHash: doc.emailVerifyTokenHash || null,
      resetPasswordTokenHash: doc.resetPasswordTokenHash || null,
      resetPasswordExpiresAt: doc.resetPasswordExpiresAt ? new Date(doc.resetPasswordExpiresAt).toISOString() : null,
      planTier: doc.planTier || 'free',
      dailyDownloadsUsed: doc.dailyDownloadsUsed || 0,
      dailyResetDate: doc.dailyResetDate || todayStr(),
      totalDownloads: doc.totalDownloads || 0,
      lastLoginAt: doc.lastLoginAt ? new Date(doc.lastLoginAt).toISOString() : null,
      avatarUrl: doc.avatarUrl || '',
      createdAt: new Date(doc.createdAt).toISOString(),
    };
  }

  toPublicUser(u: StoredUser, dailyLimit: number): PublicUser {
    const today = todayStr();
    const dailyUsed = u.dailyResetDate === today ? u.dailyDownloadsUsed : 0;
    return {
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      role: u.role,
      status: u.status,
      emailVerified: u.emailVerified,
      planTier: u.planTier,
      dailyDownloadsUsed: dailyUsed,
      dailyDownloadLimit: dailyLimit,
      totalDownloads: u.totalDownloads,
      avatarUrl: u.avatarUrl,
      createdAt: u.createdAt,
    };
  }

  // ---- System Settings ----
  async getSettings(): Promise<SystemSettingsDTO> {
    if (this.useMongo) {
      const doc: any = await SystemSettingsModel.findOne({ singletonKey: 'global' }).lean();
      if (!doc) return { ...DEFAULT_SETTINGS };
      return {
        anonymousDownloadLimit: doc.anonymousDownloadLimit,
        freeUserDailyLimit: doc.freeUserDailyLimit,
        maxConcurrentDownloads: doc.maxConcurrentDownloads,
        maxAllowedGuestQuality: doc.maxAllowedGuestQuality,
        maxAllowedFreeQuality: doc.maxAllowedFreeQuality,
        adsEnabled: doc.adsEnabled !== false,
        adModeOverride: doc.adModeOverride || DEFAULT_SETTINGS.adModeOverride,
        adsenseAutoAdsEnabled: Boolean(doc.adsenseAutoAdsEnabled),
        adPlacements: normalizeAdPlacements(doc.adPlacements),
        paymentGatewayConfigured: Boolean(doc.paymentGatewayConfigured),
        cookieConsentRequired: Boolean(doc.cookieConsentRequired),
      };
    }
    const stored = this.db.settings;
    return {
      ...DEFAULT_SETTINGS,
      anonymousDownloadLimit: stored.anonymousDownloadLimit,
      freeUserDailyLimit: stored.freeUserDailyLimit,
      maxConcurrentDownloads: stored.maxConcurrentDownloads,
      maxAllowedGuestQuality: stored.maxAllowedGuestQuality,
      maxAllowedFreeQuality: stored.maxAllowedFreeQuality,
      adsEnabled: stored.adsEnabled !== false,
      adModeOverride: stored.adModeOverride || DEFAULT_SETTINGS.adModeOverride,
      adsenseAutoAdsEnabled: Boolean(stored.adsenseAutoAdsEnabled),
      adPlacements: normalizeAdPlacements(stored.adPlacements),
      paymentGatewayConfigured: Boolean(stored.paymentGatewayConfigured),
      cookieConsentRequired: stored.cookieConsentRequired !== false,
    };
  }

  async updateSettings(patch: Partial<SystemSettingsDTO>): Promise<SystemSettingsDTO> {
    if (this.useMongo) {
      const updated: any = await SystemSettingsModel.findOneAndUpdate(
        { singletonKey: 'global' },
        { $set: patch },
        { returnDocument: 'after', upsert: true }
      ).lean();
      return {
        anonymousDownloadLimit: updated.anonymousDownloadLimit,
        freeUserDailyLimit: updated.freeUserDailyLimit,
        maxConcurrentDownloads: updated.maxConcurrentDownloads,
        maxAllowedGuestQuality: updated.maxAllowedGuestQuality,
        maxAllowedFreeQuality: updated.maxAllowedFreeQuality,
        adsEnabled: updated.adsEnabled !== false,
        adModeOverride: updated.adModeOverride || DEFAULT_SETTINGS.adModeOverride,
        adsenseAutoAdsEnabled: Boolean(updated.adsenseAutoAdsEnabled),
        adPlacements: normalizeAdPlacements(updated.adPlacements),
        paymentGatewayConfigured: Boolean(updated.paymentGatewayConfigured),
        cookieConsentRequired: Boolean(updated.cookieConsentRequired),
      };
    }
    this.db.settings = {
      ...DEFAULT_SETTINGS,
      ...this.db.settings,
      ...patch,
      adPlacements: {
        ...DEFAULT_SETTINGS.adPlacements,
        ...this.db.settings.adPlacements,
        ...(patch.adPlacements || {}),
      },
    };
    this.db.settings = await this.getSettings();
    this.saveLocal();
    return { ...this.db.settings };
  }

  // ---- Plans & Subscriptions ----
  async getPlans(): Promise<PlanDTO[]> {
    if (this.useMongo) {
      const docs: any[] = await PlanModel.find().sort({ monthlyPriceUsd: 1 }).lean();
      return docs.map((d) => ({
        id: String(d._id),
        tier: d.tier,
        name: d.name,
        tagline: d.tagline,
        monthlyPriceUsd: d.monthlyPriceUsd,
        dailyDownloadLimit: d.dailyDownloadLimit,
        maxQuality: d.maxQuality,
        maxConcurrentDownloads: d.maxConcurrentDownloads,
        batchDownloadEnabled: Boolean(d.batchDownloadEnabled),
        playlistDownloadEnabled: Boolean(d.playlistDownloadEnabled),
        adFree: Boolean(d.adFree),
        reducedAds: Boolean(d.reducedAds),
        priorityQueue: Boolean(d.priorityQueue),
        features: d.features || [],
        active: Boolean(d.active),
      }));
    }
    return [...this.db.plans].sort((a, b) => a.monthlyPriceUsd - b.monthlyPriceUsd);
  }

  async getPlanByTier(tier: PlanTier): Promise<PlanDTO> {
    const plans = await this.getPlans();
    return plans.find((p) => p.tier === tier) || plans[0];
  }

  async updatePlan(id: string, patch: Partial<Omit<PlanDTO, 'id' | 'tier'>>): Promise<PlanDTO | null> {
    if (this.useMongo) {
      const updated: any = await PlanModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { returnDocument: 'after' }
      ).lean();
      if (!updated) return null;
      return {
        id: String(updated._id),
        tier: updated.tier,
        name: updated.name,
        tagline: updated.tagline,
        monthlyPriceUsd: updated.monthlyPriceUsd,
        dailyDownloadLimit: updated.dailyDownloadLimit,
        maxQuality: updated.maxQuality,
        maxConcurrentDownloads: updated.maxConcurrentDownloads,
        batchDownloadEnabled: Boolean(updated.batchDownloadEnabled),
        playlistDownloadEnabled: Boolean(updated.playlistDownloadEnabled),
        adFree: Boolean(updated.adFree),
        reducedAds: Boolean(updated.reducedAds),
        priorityQueue: Boolean(updated.priorityQueue),
        features: updated.features || [],
        active: Boolean(updated.active),
      };
    }
    const idx = this.db.plans.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    this.db.plans[idx] = { ...this.db.plans[idx], ...patch };
    this.saveLocal();
    return this.db.plans[idx];
  }

  async createOrGetSubscription(userId: string, tier: PlanTier): Promise<StoredSubscription> {
    if (this.useMongo) {
      let sub: any = await SubscriptionModel.findOne({ userId }).lean();
      if (!sub) {
        sub = await SubscriptionModel.create({ userId, tier, status: 'active' });
      }
      return {
        id: String(sub._id),
        userId: String(sub.userId),
        tier: sub.tier,
        status: sub.status,
        currentPeriodStart: new Date(sub.currentPeriodStart).toISOString(),
        currentPeriodEnd: new Date(sub.currentPeriodEnd).toISOString(),
        cancelAtPeriodEnd: Boolean(sub.cancelAtPeriodEnd),
      };
    }
    let existing = this.db.subscriptions.find((s) => s.userId === userId);
    if (!existing) {
      existing = {
        id: newId(),
        userId,
        tier,
        status: 'active',
        currentPeriodStart: new Date().toISOString(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        cancelAtPeriodEnd: false,
      };
      this.db.subscriptions.push(existing);
      this.saveLocal();
    }
    return existing;
  }

  // ---- Users ----
  async hasAnyAdmin(): Promise<boolean> {
    if (this.useMongo) {
      const count = await UserModel.countDocuments({ role: 'admin' });
      return count > 0;
    }
    return this.db.users.some((u) => u.role === 'admin');
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const normalized = email.trim().toLowerCase();
    if (this.useMongo) {
      const doc = await UserModel.findOne({ email: normalized }).lean();
      return doc ? this.mapMongoUser(doc) : null;
    }
    return this.db.users.find((u) => u.email === normalized) || null;
  }

  async findUserById(id: string): Promise<StoredUser | null> {
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await UserModel.findById(id).lean();
      return doc ? this.mapMongoUser(doc) : null;
    }
    return this.db.users.find((u) => u.id === id) || null;
  }

  async findUserByVerifyTokenHash(hash: string): Promise<StoredUser | null> {
    if (this.useMongo) {
      const doc = await UserModel.findOne({ emailVerifyTokenHash: hash }).lean();
      return doc ? this.mapMongoUser(doc) : null;
    }
    return this.db.users.find((u) => u.emailVerifyTokenHash === hash) || null;
  }

  async findUserByResetTokenHash(hash: string): Promise<StoredUser | null> {
    if (this.useMongo) {
      const doc = await UserModel.findOne({
        resetPasswordTokenHash: hash,
        resetPasswordExpiresAt: { $gt: new Date() },
      }).lean();
      return doc ? this.mapMongoUser(doc) : null;
    }
    const now = Date.now();
    return (
      this.db.users.find(
        (user) =>
          user.resetPasswordTokenHash === hash &&
          user.resetPasswordExpiresAt &&
          new Date(user.resetPasswordExpiresAt).getTime() > now
      ) || null
    );
  }

  async updatePasswordForUser(state: PasswordState, passwordHash: string): Promise<StoredUser | null> {
    const passwordHistory = [...state.passwordHistory];
    if (state.passwordHash) passwordHistory.push(state.passwordHash);

    if (this.useMongo) {
      const doc = await UserModel.findOneAndUpdate(
        { _id: state.id, ...passwordStateFilter(state) },
        {
          $set: {
            passwordHash,
            passwordHistory,
            resetPasswordTokenHash: null,
            resetPasswordExpiresAt: null,
          },
          $inc: { sessionVersion: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      ).lean();
      return doc ? this.mapMongoUser(doc) : null;
    }

    const user = this.db.users.find((candidate) => candidate.id === state.id);
    if (!user || !passwordStateMatches(user, state)) return null;
    user.passwordHistory = passwordHistory;
    user.passwordHash = passwordHash;
    user.resetPasswordTokenHash = null;
    user.resetPasswordExpiresAt = null;
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    this.saveLocal();
    return user;
  }

  async consumePasswordResetToken(
    hash: string,
    state: PasswordState,
    passwordHash: string
  ): Promise<StoredUser | null> {
    const passwordHistory = [...state.passwordHistory];
    if (state.passwordHash) passwordHistory.push(state.passwordHash);
    if (this.useMongo) {
      const doc = await UserModel.findOneAndUpdate(
        {
          resetPasswordTokenHash: hash,
          resetPasswordExpiresAt: { $gt: new Date() },
          _id: state.id,
          ...passwordStateFilter(state),
        },
        {
          $set: {
            passwordHash,
            passwordHistory,
            resetPasswordTokenHash: null,
            resetPasswordExpiresAt: null,
          },
          $inc: { sessionVersion: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      ).lean();
      return doc ? this.mapMongoUser(doc) : null;
    }

    const now = Date.now();
    const user = this.db.users.find(
      (candidate) =>
        candidate.id === state.id &&
        candidate.resetPasswordTokenHash === hash &&
        candidate.resetPasswordExpiresAt &&
        new Date(candidate.resetPasswordExpiresAt).getTime() > now &&
        passwordStateMatches(candidate, state)
    );
    if (!user) return null;
    user.passwordHistory = passwordHistory;
    user.passwordHash = passwordHash;
    user.resetPasswordTokenHash = null;
    user.resetPasswordExpiresAt = null;
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    this.saveLocal();
    return user;
  }

  async clearPasswordResetToken(userId: string, hash: string): Promise<void> {
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(userId)) return;
      await UserModel.updateOne(
        { _id: userId, resetPasswordTokenHash: hash },
        { $set: { resetPasswordTokenHash: null, resetPasswordExpiresAt: null } }
      );
      return;
    }
    const user = this.db.users.find(
      (candidate) => candidate.id === userId && candidate.resetPasswordTokenHash === hash
    );
    if (!user) return;
    user.resetPasswordTokenHash = null;
    user.resetPasswordExpiresAt = null;
    this.saveLocal();
  }

  async createUser(input: {
    fullName: string;
    email: string;
    passwordHash?: string;
    googleId?: string;
    role?: UserRole;
    emailVerified?: boolean;
    emailVerifyTokenHash?: string | null;
  }): Promise<StoredUser> {
    const normalized = input.email.trim().toLowerCase();
    if (this.useMongo) {
      const doc = await UserModel.create({
        fullName: input.fullName.trim(),
        email: normalized,
        passwordHash: input.passwordHash,
        passwordHistory: [],
        googleId: input.googleId,
        sessionVersion: 0,
        role: input.role || 'user',
        status: 'active',
        emailVerified: Boolean(input.emailVerified),
        emailVerifyTokenHash: input.emailVerifyTokenHash || null,
        planTier: 'free',
        dailyResetDate: todayStr(),
      });
      await this.createOrGetSubscription(String(doc._id), 'free');
      return this.mapMongoUser(doc);
    }

    const user: StoredUser = {
      id: newId(),
      fullName: input.fullName.trim(),
      email: normalized,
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
      dailyResetDate: todayStr(),
      totalDownloads: 0,
      lastLoginAt: new Date().toISOString(),
      avatarUrl: '',
      createdAt: new Date().toISOString(),
    };
    this.db.users.push(user);
    this.saveLocal();
    await this.createOrGetSubscription(user.id, 'free');
    return user;
  }

  async updateUser(id: string, patch: Partial<StoredUser>): Promise<StoredUser | null> {
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await UserModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { returnDocument: 'after' }
      ).lean();
      return doc ? this.mapMongoUser(doc) : null;
    }
    const idx = this.db.users.findIndex((u) => u.id === id);
    if (idx === -1) return null;
    this.db.users[idx] = { ...this.db.users[idx], ...patch };
    this.saveLocal();
    return this.db.users[idx];
  }

  async deleteUser(id: string): Promise<void> {
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(id)) return;
      await Promise.all([
        UserModel.findByIdAndDelete(id),
        RefreshTokenModel.deleteMany({ userId: id }),
        SubscriptionModel.deleteMany({ userId: id }),
        DownloadHistoryModel.deleteMany({ userId: id }),
      ]);
      return;
    }
    this.db.users = this.db.users.filter((u) => u.id !== id);
    this.db.refreshTokens = this.db.refreshTokens.filter((t) => t.userId !== id);
    this.db.subscriptions = this.db.subscriptions.filter((s) => s.userId !== id);
    this.db.histories = this.db.histories.filter((h) => h.userId !== id);
    this.saveLocal();
  }

  async incrementUserDownloadCount(userId: string): Promise<void> {
    const today = todayStr();
    if (this.useMongo) {
      const u: any = await UserModel.findById(userId);
      if (!u) return;
      if (u.dailyResetDate !== today) {
        u.dailyDownloadsUsed = 1;
        u.dailyResetDate = today;
      } else {
        u.dailyDownloadsUsed += 1;
      }
      u.totalDownloads += 1;
      await u.save();
      return;
    }
    const u = this.db.users.find((x) => x.id === userId);
    if (!u) return;
    if (u.dailyResetDate !== today) {
      u.dailyDownloadsUsed = 1;
      u.dailyResetDate = today;
    } else {
      u.dailyDownloadsUsed += 1;
    }
    u.totalDownloads += 1;
    this.saveLocal();
  }

  async listUsers(page = 1, limit = 20, search = ''): Promise<{ items: StoredUser[]; total: number }> {
    const cleanSearch = search.trim().toLowerCase();
    if (this.useMongo) {
      const filter = cleanSearch
        ? {
            $or: [
              { fullName: { $regex: cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
              { email: { $regex: cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
            ],
          }
        : {};
      const [docs, total] = await Promise.all([
        UserModel.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        UserModel.countDocuments(filter),
      ]);
      return { items: docs.map((d) => this.mapMongoUser(d)), total };
    }
    const filtered = cleanSearch
      ? this.db.users.filter(
          (u) => u.fullName.toLowerCase().includes(cleanSearch) || u.email.includes(cleanSearch)
        )
      : this.db.users;
    const sorted = [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      items: sorted.slice((page - 1) * limit, page * limit),
      total: sorted.length,
    };
  }

  // ---- Refresh Tokens ----
  async saveRefreshToken(input: {
    userId: string;
    sessionVersion: number;
    tokenHash: string;
    userAgent: string;
    expiresAt: Date;
  }): Promise<void> {
    if (this.useMongo) {
      await RefreshTokenModel.create(input);
      return;
    }
    this.db.refreshTokens.push({
      id: newId(),
      userId: input.userId,
      sessionVersion: input.sessionVersion,
      tokenHash: input.tokenHash,
      revoked: false,
      userAgent: input.userAgent,
      expiresAt: input.expiresAt.toISOString(),
    });
    this.saveLocal();
  }

  async findValidRefreshToken(tokenHash: string): Promise<StoredRefreshToken | null> {
    if (this.useMongo) {
      const doc: any = await RefreshTokenModel.findOne({
        tokenHash,
        revoked: false,
        expiresAt: { $gt: new Date() },
      }).lean();
      if (!doc) return null;
      return {
        id: String(doc._id),
        userId: String(doc.userId),
        sessionVersion: doc.sessionVersion || 0,
        tokenHash: doc.tokenHash,
        revoked: doc.revoked,
        userAgent: doc.userAgent || '',
        expiresAt: new Date(doc.expiresAt).toISOString(),
      };
    }
    const now = Date.now();
    return (
      this.db.refreshTokens.find(
        (t) => t.tokenHash === tokenHash && !t.revoked && new Date(t.expiresAt).getTime() > now
      ) || null
    );
  }

  async revokeRefreshToken(tokenHash: string): Promise<void> {
    if (this.useMongo) {
      await RefreshTokenModel.updateOne({ tokenHash }, { $set: { revoked: true } });
      return;
    }
    const tok = this.db.refreshTokens.find((t) => t.tokenHash === tokenHash);
    if (tok) {
      tok.revoked = true;
      this.saveLocal();
    }
  }

  async revokeAllUserTokens(userId: string): Promise<void> {
    if (this.useMongo) {
      await RefreshTokenModel.updateMany({ userId }, { $set: { revoked: true } });
      return;
    }
    for (const t of this.db.refreshTokens) {
      if (t.userId === userId) t.revoked = true;
    }
    this.saveLocal();
  }

  // ---- Anonymous Visitors ----
  async getOrCreateVisitor(
    visitorId: string,
    userAgentHash: string,
    ipHash: string
  ): Promise<StoredVisitor> {
    if (this.useMongo) {
      let doc: any;
      try {
        doc = await AnonymousVisitorModel.findOneAndUpdate(
          { visitorId },
          {
            $setOnInsert: {
              visitorId,
              usedDownloads: 0,
              userAgentHash,
              lastIpHash: ipHash,
            },
          },
          { upsert: true, returnDocument: 'after' }
        ).lean();
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        doc = await AnonymousVisitorModel.findOne({ visitorId }).lean();
        if (!doc) throw err;
      }
      return {
        id: String(doc._id),
        visitorId: doc.visitorId,
        usedDownloads: doc.usedDownloads || 0,
        userAgentHash: doc.userAgentHash || '',
        lastIpHash: doc.lastIpHash || '',
        linkedUserId: doc.linkedUserId ? String(doc.linkedUserId) : null,
        lastDownloadAt: doc.lastDownloadAt ? new Date(doc.lastDownloadAt).toISOString() : null,
        createdAt: new Date(doc.createdAt).toISOString(),
      };
    }
    let v = this.db.visitors.find((x) => x.visitorId === visitorId);
    if (!v) {
      v = {
        id: newId(),
        visitorId,
        usedDownloads: 0,
        userAgentHash,
        lastIpHash: ipHash,
        linkedUserId: null,
        lastDownloadAt: null,
        createdAt: new Date().toISOString(),
      };
      this.db.visitors.push(v);
      this.saveLocal();
    }
    return v;
  }

  async incrementVisitorDownloadCount(visitorId: string): Promise<StoredVisitor | null> {
    if (this.useMongo) {
      const doc: any = await AnonymousVisitorModel.findOneAndUpdate(
        { visitorId },
        { $inc: { usedDownloads: 1 }, $set: { lastDownloadAt: new Date() } },
        { returnDocument: 'after' }
      ).lean();
      if (!doc) return null;
      return {
        id: String(doc._id),
        visitorId: doc.visitorId,
        usedDownloads: doc.usedDownloads,
        userAgentHash: doc.userAgentHash || '',
        lastIpHash: doc.lastIpHash || '',
        linkedUserId: doc.linkedUserId ? String(doc.linkedUserId) : null,
        lastDownloadAt: doc.lastDownloadAt ? new Date(doc.lastDownloadAt).toISOString() : null,
        createdAt: new Date(doc.createdAt).toISOString(),
      };
    }
    const v = this.db.visitors.find((x) => x.visitorId === visitorId);
    if (!v) return null;
    v.usedDownloads += 1;
    v.lastDownloadAt = new Date().toISOString();
    this.saveLocal();
    return v;
  }

  async linkVisitorToUser(visitorId: string, userId: string): Promise<void> {
    if (this.useMongo) {
      const visitorDoc: any = await AnonymousVisitorModel.findOneAndUpdate(
        { visitorId, linkedUserId: null },
        { $set: { linkedUserId: userId } },
        { returnDocument: 'before' }
      ).lean();
      if (visitorDoc && visitorDoc.usedDownloads > 0) {
        await UserModel.updateOne(
          { _id: userId },
          { $inc: { totalDownloads: visitorDoc.usedDownloads } }
        );
      }
      await Promise.all([
        DownloadHistoryModel.updateMany({ visitorId, userId: null }, { $set: { userId } }),
        DownloadModel.updateMany({ visitorId, userId: null }, { $set: { userId } }),
      ]);
      return;
    }
    const v = this.db.visitors.find((x) => x.visitorId === visitorId);
    if (v && !v.linkedUserId) {
      v.linkedUserId = userId;
      const u = this.db.users.find((x) => x.id === userId);
      if (u && v.usedDownloads > 0) {
        u.totalDownloads += v.usedDownloads;
      }
    }
    for (const h of this.db.histories) {
      if (h.visitorId === visitorId && !h.userId) h.userId = userId;
    }
    for (const d of this.db.downloads) {
      if (d.visitorId === visitorId && !d.userId) d.userId = userId;
    }
    this.saveLocal();
  }

  // ---- Download Jobs & History ----
  async createJob(job: StoredJob): Promise<StoredJob> {
    if (this.useMongo) {
      await DownloadJobModel.create({
        jobId: job.id,
        userId: job.userId,
        visitorId: job.visitorId,
        url: job.url,
        platform: job.platform,
        title: job.title,
        channelName: job.channelName,
        thumbnailUrl: job.thumbnailUrl,
        format: job.format,
        quality: job.quality,
        status: job.status,
        progress: job.progress,
        speedText: job.speedText,
        etaText: job.etaText,
        fileSizeBytes: job.fileSizeBytes,
        fileName: job.fileName,
        filePath: job.filePath,
        quotaCounted: job.quotaCounted,
        errorMessage: job.errorMessage,
        expiresAt: new Date(job.expiresAt),
      });
      return job;
    }
    this.db.jobs.unshift(job);
    if (this.db.jobs.length > 200) {
      this.db.jobs = this.db.jobs.slice(0, 200);
    }
    this.saveLocal();
    return job;
  }

  async updateJob(jobId: string, patch: Partial<StoredJob>): Promise<StoredJob | null> {
    if (this.useMongo) {
      const updateDoc: Record<string, unknown> = { ...patch };
      if (patch.completedAt) updateDoc.completedAt = new Date(patch.completedAt);
      if (patch.expiresAt) updateDoc.expiresAt = new Date(patch.expiresAt);
      const doc: any = await DownloadJobModel.findOneAndUpdate(
        { jobId },
        { $set: updateDoc },
        { returnDocument: 'after' }
      ).lean();
      if (!doc) return null;
      return {
        id: doc.jobId,
        userId: doc.userId ? String(doc.userId) : null,
        visitorId: doc.visitorId || null,
        url: doc.url,
        platform: doc.platform,
        title: doc.title,
        channelName: doc.channelName,
        thumbnailUrl: doc.thumbnailUrl || '',
        format: doc.format,
        quality: doc.quality,
        status: doc.status,
        progress: doc.progress,
        speedText: doc.speedText,
        etaText: doc.etaText,
        fileSizeBytes: doc.fileSizeBytes ?? null,
        fileName: doc.fileName ?? null,
        filePath: doc.filePath ?? null,
        downloadReady:
          doc.status === 'completed' && Boolean(doc.filePath) && Boolean(doc.quotaCounted),
        quotaCounted: Boolean(doc.quotaCounted),
        errorMessage: doc.errorMessage ?? null,
        createdAt: new Date(doc.createdAt).toISOString(),
        completedAt: doc.completedAt ? new Date(doc.completedAt).toISOString() : null,
        expiresAt: new Date(doc.expiresAt).toISOString(),
      };
    }
    const idx = this.db.jobs.findIndex((j) => j.id === jobId);
    if (idx === -1) return null;
    this.db.jobs[idx] = { ...this.db.jobs[idx], ...patch };
    this.db.jobs[idx].downloadReady =
      this.db.jobs[idx].status === 'completed' &&
      Boolean(this.db.jobs[idx].filePath) &&
      Boolean(this.db.jobs[idx].quotaCounted);
    this.saveLocal();
    return this.db.jobs[idx];
  }

  async updateJobIfStatuses(
    jobId: string,
    expectedStatuses: DownloadStatus[],
    patch: Partial<StoredJob>
  ): Promise<StoredJob | null> {
    if (this.useMongo) {
      const updateDoc: Record<string, unknown> = { ...patch };
      if (patch.completedAt) updateDoc.completedAt = new Date(patch.completedAt);
      if (patch.expiresAt) updateDoc.expiresAt = new Date(patch.expiresAt);
      const updated = await DownloadJobModel.findOneAndUpdate(
        { jobId, status: { $in: expectedStatuses } },
        { $set: updateDoc },
        { returnDocument: 'after' }
      ).lean();
      return updated ? this.getJob(jobId) : null;
    }

    const job = this.db.jobs.find(
      (item) => item.id === jobId && expectedStatuses.includes(item.status)
    );
    if (!job) return null;
    Object.assign(job, patch);
    job.downloadReady =
      job.status === 'completed' && Boolean(job.filePath) && Boolean(job.quotaCounted);
    this.saveLocal();
    return job;
  }

  async getJob(jobId: string): Promise<StoredJob | null> {
    if (this.useMongo) {
      const doc: any = await DownloadJobModel.findOne({ jobId }).lean();
      if (!doc) return null;
      return {
        id: doc.jobId,
        userId: doc.userId ? String(doc.userId) : null,
        visitorId: doc.visitorId || null,
        url: doc.url,
        platform: doc.platform,
        title: doc.title,
        channelName: doc.channelName,
        thumbnailUrl: doc.thumbnailUrl || '',
        format: doc.format,
        quality: doc.quality,
        status: doc.status,
        progress: doc.progress,
        speedText: doc.speedText,
        etaText: doc.etaText,
        fileSizeBytes: doc.fileSizeBytes ?? null,
        fileName: doc.fileName ?? null,
        filePath: doc.filePath ?? null,
        downloadReady:
          doc.status === 'completed' && Boolean(doc.filePath) && Boolean(doc.quotaCounted),
        quotaCounted: Boolean(doc.quotaCounted),
        errorMessage: doc.errorMessage ?? null,
        createdAt: new Date(doc.createdAt).toISOString(),
        completedAt: doc.completedAt ? new Date(doc.completedAt).toISOString() : null,
        expiresAt: new Date(doc.expiresAt).toISOString(),
      };
    }
    return this.db.jobs.find((j) => j.id === jobId) || null;
  }

  async listJobsForActor(userId: string | null, visitorId: string | null): Promise<StoredJob[]> {
    if (this.useMongo) {
      const query = userId ? { userId } : { visitorId };
      const docs: any[] = await DownloadJobModel.find(query).sort({ createdAt: -1 }).limit(30).lean();
      return docs.map((doc) => ({
        id: doc.jobId,
        userId: doc.userId ? String(doc.userId) : null,
        visitorId: doc.visitorId || null,
        url: doc.url,
        platform: doc.platform,
        title: doc.title,
        channelName: doc.channelName,
        thumbnailUrl: doc.thumbnailUrl || '',
        format: doc.format,
        quality: doc.quality,
        status: doc.status,
        progress: doc.progress,
        speedText: doc.speedText,
        etaText: doc.etaText,
        fileSizeBytes: doc.fileSizeBytes ?? null,
        fileName: doc.fileName ?? null,
        filePath: doc.filePath ?? null,
        downloadReady:
          doc.status === 'completed' && Boolean(doc.filePath) && Boolean(doc.quotaCounted),
        quotaCounted: Boolean(doc.quotaCounted),
        errorMessage: doc.errorMessage ?? null,
        createdAt: new Date(doc.createdAt).toISOString(),
        completedAt: doc.completedAt ? new Date(doc.completedAt).toISOString() : null,
        expiresAt: new Date(doc.expiresAt).toISOString(),
      }));
    }
    return this.db.jobs
      .filter((j) => (userId ? j.userId === userId : j.visitorId === visitorId))
      .slice(0, 30);
  }

  async countActiveJobs(userId: string | null, visitorId: string | null): Promise<number> {
    const activeStatuses: DownloadStatus[] = [
      'queued',
      'analyzing',
      'downloading',
      'processing',
      'finalizing',
    ];
    if (this.useMongo) {
      const filter = userId
        ? { userId, status: { $in: activeStatuses } }
        : { visitorId, status: { $in: activeStatuses } };
      return DownloadJobModel.countDocuments(filter);
    }
    return this.db.jobs.filter(
      (j) =>
        activeStatuses.includes(j.status) &&
        (userId ? j.userId === userId : j.visitorId === visitorId)
    ).length;
  }

  async countActiveJobsTotal(): Promise<number> {
    const activeStatuses: DownloadStatus[] = [
      'queued',
      'analyzing',
      'downloading',
      'processing',
      'finalizing',
    ];
    if (this.useMongo) {
      return DownloadJobModel.countDocuments({
        status: { $in: activeStatuses },
      });
    }
    return this.db.jobs.filter((job) => activeStatuses.includes(job.status)).length;
  }

  async failInterruptedJobs(): Promise<StoredJob[]> {
    const interruptedStatuses: DownloadStatus[] = [
      'analyzing',
      'downloading',
      'processing',
      'finalizing',
    ];
    const jobIds = this.useMongo
      ? (
          await DownloadJobModel.find({ status: { $in: interruptedStatuses } })
            .select({ jobId: 1 })
            .lean()
        ).map((job: { jobId: string }) => job.jobId)
      : this.db.jobs
          .filter((job) => interruptedStatuses.includes(job.status))
          .map((job) => job.id);
    const failedJobs: StoredJob[] = [];

    for (const jobId of jobIds) {
      const failedJob = await this.updateJobIfStatuses(jobId, interruptedStatuses, {
        status: 'failed',
        speedText: 'Failed',
        etaText: '—',
        downloadReady: false,
        errorMessage: 'The server restarted before this download completed. Retry the job.',
      });
      if (failedJob) failedJobs.push(failedJob);
    }

    return failedJobs;
  }

  async listQueuedJobs(limit = 5): Promise<StoredJob[]> {
    if (this.useMongo) {
      const docs: any[] = await DownloadJobModel.find({ status: 'queued' })
        .sort({ createdAt: 1 })
        .limit(limit)
        .lean();
      return docs.map((doc) => ({
        id: doc.jobId,
        userId: doc.userId ? String(doc.userId) : null,
        visitorId: doc.visitorId || null,
        url: doc.url,
        platform: doc.platform,
        title: doc.title,
        channelName: doc.channelName,
        thumbnailUrl: doc.thumbnailUrl || '',
        format: doc.format,
        quality: doc.quality,
        status: doc.status,
        progress: doc.progress,
        speedText: doc.speedText,
        etaText: doc.etaText,
        fileSizeBytes: doc.fileSizeBytes ?? null,
        fileName: doc.fileName ?? null,
        filePath: doc.filePath ?? null,
        downloadReady: false,
        quotaCounted: Boolean(doc.quotaCounted),
        errorMessage: doc.errorMessage ?? null,
        createdAt: new Date(doc.createdAt).toISOString(),
        completedAt: null,
        expiresAt: new Date(doc.expiresAt).toISOString(),
      }));
    }
    return this.db.jobs
      .filter((j) => j.status === 'queued')
      .slice(-limit)
      .reverse();
  }

  async claimQueuedJob(jobId: string): Promise<boolean> {
    if (this.useMongo) {
      const claimed = await DownloadJobModel.findOneAndUpdate(
        { jobId, status: 'queued' },
        { $set: { status: 'analyzing', progress: 3, speedText: 'Claimed by worker' } },
        { returnDocument: 'after' }
      ).lean();
      return Boolean(claimed);
    }
    const job = this.db.jobs.find((j) => j.id === jobId);
    if (!job || job.status !== 'queued') return false;
    job.status = 'analyzing';
    job.progress = 3;
    job.speedText = 'Claimed by worker';
    this.saveLocal();
    return true;
  }

  async recordDownloadHistory(entry: {
    userId: string | null;
    visitorId: string | null;
    url: string;
    platform: string;
    title: string;
    channelName: string;
    thumbnailUrl: string;
    format: MediaFormat;
    quality: string;
    fileSizeBytes: number | null;
    status: 'completed' | 'failed' | 'cancelled';
  }): Promise<void> {
    if (this.useMongo) {
      const dl = await DownloadModel.create(entry);
      await DownloadHistoryModel.create({
        ...entry,
        downloadId: dl._id,
      });
      return;
    }
    const item: StoredHistory = {
      id: newId(),
      userId: entry.userId,
      visitorId: entry.visitorId,
      url: entry.url,
      platform: entry.platform,
      title: entry.title,
      channelName: entry.channelName,
      thumbnailUrl: entry.thumbnailUrl,
      format: entry.format,
      quality: entry.quality,
      fileSizeBytes: entry.fileSizeBytes,
      status: entry.status,
      createdAt: new Date().toISOString(),
    };
    this.db.downloads.unshift(item);
    this.db.histories.unshift(item);
    this.saveLocal();
  }

  async listHistory(params: {
    userId?: string | null;
    visitorId?: string | null;
    all?: boolean;
    page?: number;
    limit?: number;
    search?: string;
    status?: string;
  }): Promise<{ items: DownloadHistoryDTO[]; total: number }> {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const search = (params.search || '').trim().toLowerCase();

    if (this.useMongo) {
      const filter: Record<string, unknown> = {};
      if (!params.all) {
        if (params.userId) filter.userId = params.userId;
        else if (params.visitorId) filter.visitorId = params.visitorId;
      }
      if (params.status && params.status !== 'all') {
        filter.status = params.status;
      }
      if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.$or = [
          { title: { $regex: escaped, $options: 'i' } },
          { platform: { $regex: escaped, $options: 'i' } },
          { url: { $regex: escaped, $options: 'i' } },
        ];
      }
      const [docs, total] = await Promise.all([
        DownloadHistoryModel.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        DownloadHistoryModel.countDocuments(filter),
      ]);
      return {
        items: docs.map((d: any) => ({
          id: String(d._id),
          url: d.url,
          platform: d.platform,
          title: d.title,
          channelName: d.channelName,
          thumbnailUrl: d.thumbnailUrl || '',
          format: d.format,
          quality: d.quality,
          fileSizeBytes: d.fileSizeBytes ?? null,
          status: d.status,
          createdAt: new Date(d.createdAt).toISOString(),
        })),
        total,
      };
    }

    let list = [...this.db.histories];
    if (!params.all) {
      list = list.filter((h) =>
        params.userId ? h.userId === params.userId : h.visitorId === params.visitorId
      );
    }
    if (params.status && params.status !== 'all') {
      list = list.filter((h) => h.status === params.status);
    }
    if (search) {
      list = list.filter(
        (h) =>
          h.title.toLowerCase().includes(search) ||
          h.platform.toLowerCase().includes(search) ||
          h.url.toLowerCase().includes(search)
      );
    }
    list.sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
    );
    return {
      items: list.slice((page - 1) * limit, page * limit),
      total: list.length,
    };
  }

  async deleteAdminHistoryRecord(
    id: string
  ): Promise<{ deletedCount: number; total: number }> {
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return { deletedCount: 0, total: await DownloadHistoryModel.countDocuments({}) };
      }
      const deleted = await DownloadHistoryModel.deleteOne({
        _id: new mongoose.Types.ObjectId(id),
      });
      return {
        deletedCount: deleted.deletedCount || 0,
        total: await DownloadHistoryModel.countDocuments({}),
      };
    }

    const index = this.db.histories.findIndex((entry) => entry.id === id);
    if (index >= 0) {
      this.db.histories.splice(index, 1);
      this.saveLocal();
      return { deletedCount: 1, total: this.db.histories.length };
    }
    return { deletedCount: 0, total: this.db.histories.length };
  }

  async deleteAllAdminHistory(): Promise<{ deletedCount: number; total: number }> {
    if (this.useMongo) {
      const deleted = await DownloadHistoryModel.deleteMany({});
      return {
        deletedCount: deleted.deletedCount || 0,
        total: await DownloadHistoryModel.countDocuments({}),
      };
    }

    const deletedCount = this.db.histories.length;
    if (deletedCount > 0) {
      this.db.histories = [];
      this.saveLocal();
    }
    return { deletedCount, total: this.db.histories.length };
  }

  async deleteHistoryRecord(id: string, owner: HistoryOwner): Promise<boolean> {
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const ownerFilter = mongoHistoryOwnerFilter(owner);
      if (!ownerFilter) return false;
      const deleted = await DownloadHistoryModel.findOneAndDelete({
        _id: id,
        ...ownerFilter,
      }).lean();
      if (!deleted) return false;
      if (deleted.downloadId) {
        await DownloadModel.deleteOne({
          _id: deleted.downloadId,
          ...ownerFilter,
        });
      }
      return true;
    }

    const index = this.db.histories.findIndex(
      (entry) => entry.id === id && historyOwnerMatches(entry, owner)
    );
    if (index < 0) return false;
    const [deleted] = this.db.histories.splice(index, 1);
    this.db.downloads = this.db.downloads.filter(
      (entry) => entry.id !== deleted.id || !historyOwnerMatches(entry, owner)
    );
    this.saveLocal();
    return true;
  }

  async deleteAllHistory(owner: HistoryOwner): Promise<number> {
    if (this.useMongo) {
      const ownerFilter = mongoHistoryOwnerFilter(owner);
      if (!ownerFilter) return 0;
      const entries = await DownloadHistoryModel.find(ownerFilter).select('downloadId').lean();
      const downloadIds = entries.map((entry: { downloadId?: unknown }) => entry.downloadId).filter(Boolean);
      const [historyResult] = await Promise.all([
        DownloadHistoryModel.deleteMany(ownerFilter),
        downloadIds.length
          ? DownloadModel.deleteMany({ _id: { $in: downloadIds }, ...ownerFilter })
          : Promise.resolve(null),
      ]);
      return historyResult.deletedCount || 0;
    }

    const ownedIds = new Set(
      this.db.histories.filter((entry) => historyOwnerMatches(entry, owner)).map((entry) => entry.id)
    );
    if (ownedIds.size === 0) return 0;
    this.db.histories = this.db.histories.filter((entry) => !ownedIds.has(entry.id));
    this.db.downloads = this.db.downloads.filter((entry) => !ownedIds.has(entry.id));
    this.saveLocal();
    return ownedIds.size;
  }

  // ---- Advertisements & Analytics ----
  async listAds(onlyActiveNow = false): Promise<AdvertisementDTO[]> {
    const now = Date.now();
    if (this.useMongo) {
      const filter: Record<string, unknown> = {};
      if (onlyActiveNow) {
        const d = new Date();
        filter.enabled = true;
        filter.startDate = { $lte: d };
        filter.endDate = { $gte: d };
      }
      const docs: any[] = await AdvertisementModel.find(filter).sort({ createdAt: -1 }).lean();
      return docs.map((a) => ({
        id: String(a._id),
        title: a.title,
        description: a.description || '',
        placement: a.placement,
        type: a.type,
        imageUrl: a.imageUrl || '',
        targetUrl: a.targetUrl || '',
        ctaText: a.ctaText || 'Learn more',
        dimensions: a.dimensions || '728x90',
        adsenseSlotId: a.adsenseSlotId || '',
        startDate: new Date(a.startDate).toISOString(),
        endDate: new Date(a.endDate).toISOString(),
        enabled: Boolean(a.enabled),
        impressions: a.impressions || 0,
        clicks: a.clicks || 0,
      }));
    }
    let ads = [...this.db.ads];
    if (onlyActiveNow) {
      ads = ads.filter(
        (a) =>
          a.enabled &&
          new Date(a.startDate).getTime() <= now &&
          new Date(a.endDate).getTime() >= now
      );
    }
    return ads;
  }

  async createAd(input: {
    title: string;
    description: string;
    placement: AdPlacement;
    type: AdType;
    imageUrl?: string;
    targetUrl?: string;
    ctaText?: string;
    dimensions: string;
    adsenseSlotId?: string;
    startDate: string;
    endDate: string;
    enabled: boolean;
  }): Promise<AdvertisementDTO> {
    if (this.useMongo) {
      const doc: any = await AdvertisementModel.create({
        ...input,
        startDate: new Date(input.startDate),
        endDate: new Date(input.endDate),
      });
      return {
        id: String(doc._id),
        title: doc.title,
        description: doc.description || '',
        placement: doc.placement,
        type: doc.type,
        imageUrl: doc.imageUrl || '',
        targetUrl: doc.targetUrl || '',
        ctaText: doc.ctaText || 'Learn more',
        dimensions: doc.dimensions,
        adsenseSlotId: doc.adsenseSlotId || '',
        startDate: new Date(doc.startDate).toISOString(),
        endDate: new Date(doc.endDate).toISOString(),
        enabled: Boolean(doc.enabled),
        impressions: 0,
        clicks: 0,
      };
    }
    const created: AdvertisementDTO = {
      id: `ad-${newId()}`,
      ...input,
      impressions: 0,
      clicks: 0,
    };
    this.db.ads.unshift(created);
    this.saveLocal();
    return created;
  }

  async updateAd(id: string, patch: Partial<AdvertisementDTO>): Promise<AdvertisementDTO | null> {
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updateObj: Record<string, unknown> = { ...patch };
      if (patch.startDate) updateObj.startDate = new Date(patch.startDate);
      if (patch.endDate) updateObj.endDate = new Date(patch.endDate);
      const doc: any = await AdvertisementModel.findByIdAndUpdate(
        id,
        { $set: updateObj },
        { returnDocument: 'after' }
      ).lean();
      if (!doc) return null;
      return {
        id: String(doc._id),
        title: doc.title,
        description: doc.description || '',
        placement: doc.placement,
        type: doc.type,
        imageUrl: doc.imageUrl || '',
        targetUrl: doc.targetUrl || '',
        ctaText: doc.ctaText || 'Learn more',
        dimensions: doc.dimensions,
        adsenseSlotId: doc.adsenseSlotId || '',
        startDate: new Date(doc.startDate).toISOString(),
        endDate: new Date(doc.endDate).toISOString(),
        enabled: Boolean(doc.enabled),
        impressions: doc.impressions || 0,
        clicks: doc.clicks || 0,
      };
    }
    const idx = this.db.ads.findIndex((a) => a.id === id);
    if (idx === -1) return null;
    this.db.ads[idx] = { ...this.db.ads[idx], ...patch };
    this.saveLocal();
    return this.db.ads[idx];
  }

  async deleteAd(id: string): Promise<boolean> {
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await AdvertisementModel.findByIdAndDelete(id);
      return Boolean(res);
    }
    const prev = this.db.ads.length;
    this.db.ads = this.db.ads.filter((a) => a.id !== id);
    if (this.db.ads.length !== prev) {
      this.saveLocal();
      return true;
    }
    return false;
  }

  async recordAdEvent(
    adId: string,
    eventType: 'impression' | 'click',
    userId: string | null,
    visitorId: string | null
  ): Promise<void> {
    const field = eventType === 'impression' ? 'impressions' : 'clicks';
    if (this.useMongo) {
      if (!mongoose.Types.ObjectId.isValid(adId)) return;
      const ad: any = await AdvertisementModel.findByIdAndUpdate(
        adId,
        { $inc: { [field]: 1 } },
        { returnDocument: 'after' }
      ).lean();
      if (ad) {
        await AdAnalyticsModel.create({
          adId,
          placement: ad.placement,
          eventType,
          userId,
          visitorId,
        });
      }
      return;
    }
    const ad = this.db.ads.find((a) => a.id === adId);
    if (!ad) return;
    ad[field] += 1;
    this.db.adAnalytics.push({
      id: newId(),
      adId,
      placement: ad.placement,
      eventType,
      userId,
      visitorId,
      dateKey: todayStr(),
      createdAt: new Date().toISOString(),
    });
    if (this.db.adAnalytics.length > 2000) {
      this.db.adAnalytics = this.db.adAnalytics.slice(-2000);
    }
    this.saveLocal();
  }

  // ---- Admin Stats ----
  async getAdminOverviewStats(caps?: {
    deploymentMode?: DeploymentMode;
    queueMode?: QueueMode;
    engineMode?: EngineMode;
  }): Promise<AdminOverviewStats> {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const activeStatuses: DownloadStatus[] = [
      'queued',
      'analyzing',
      'downloading',
      'processing',
      'finalizing',
    ];
    const databaseMode = this.getDatabaseMode();
    const deploymentMode = caps?.deploymentMode ?? ENV.DEPLOYMENT_MODE;
    const engineMode =
      caps?.engineMode ??
      resolveEngineMode({
        deploymentMode,
        ytdlpReady: Boolean(ENV.YTDLP_BIN),
        ffmpegReady: Boolean(ENV.FFMPEG_BIN),
      });
    const queueMode =
      caps?.queueMode ??
      resolveQueueMode({
        redisConfigured: Boolean(ENV.REDIS_URL && ENV.REDIS_QUEUE_ENABLED),
        redisCompatible: false,
        workerSeparated: ENV.WORKER_MODE === 'separate',
        databaseMode,
      });

    if (this.useMongo) {
      const [
        totalUsers,
        activeUsers,
        totalAnonymousVisitors,
        totalDownloads,
        dailyDownloads,
        failedDownloads,
        activeJobs,
      ] = await Promise.all([
        UserModel.countDocuments(),
        UserModel.countDocuments({ status: 'active' }),
        AnonymousVisitorModel.countDocuments(),
        DownloadModel.countDocuments(),
        DownloadModel.countDocuments({ createdAt: { $gte: startOfDay } }),
        DownloadModel.countDocuments({ status: 'failed' }),
        DownloadJobModel.countDocuments({ status: { $in: activeStatuses } }),
      ]);
      return {
        totalUsers,
        activeUsers,
        totalAnonymousVisitors,
        totalDownloads,
        dailyDownloads,
        failedDownloads,
        activeJobs,
        engineMode,
        databaseMode: 'mongodb',
        deploymentMode,
        queueMode,
      };
    }

    const startIso = startOfDay.toISOString();
    return {
      totalUsers: this.db.users.length,
      activeUsers: this.db.users.filter((u) => u.status === 'active').length,
      totalAnonymousVisitors: this.db.visitors.length,
      totalDownloads: this.db.downloads.length,
      dailyDownloads: this.db.downloads.filter((d) => d.createdAt >= startIso).length,
      failedDownloads: this.db.downloads.filter((d) => d.status === 'failed').length,
      activeJobs: this.db.jobs.filter((j) => activeStatuses.includes(j.status)).length,
      engineMode,
      databaseMode: 'local-store',
      deploymentMode,
      queueMode,
    };
  }
}

export const repo = new Repository();
