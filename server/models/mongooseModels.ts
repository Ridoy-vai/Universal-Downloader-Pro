import mongoose, { Schema, type InferSchemaType } from 'mongoose';

const UserSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: false },
    passwordHistory: { type: [String], default: [] },
    googleId: { type: String, sparse: true, index: true },
    sessionVersion: { type: Number, default: 0, min: 0 },
    role: { type: String, enum: ['user', 'admin'], default: 'user', required: true },
    status: { type: String, enum: ['active', 'blocked'], default: 'active', required: true },
    emailVerified: { type: Boolean, default: false },
    emailVerifyTokenHash: { type: String, default: null },
    resetPasswordTokenHash: { type: String, default: null },
    resetPasswordExpiresAt: { type: Date, default: null },
    planTier: { type: String, enum: ['free', 'premium', 'pro'], default: 'free', required: true },
    dailyDownloadsUsed: { type: Number, default: 0, min: 0 },
    dailyResetDate: { type: String, default: () => new Date().toISOString().slice(0, 10) },
    totalDownloads: { type: Number, default: 0, min: 0 },
    lastLoginAt: { type: Date, default: null },
    avatarUrl: { type: String, default: '' },
  },
  { timestamps: true }
);

const AnonymousVisitorSchema = new Schema(
  {
    visitorId: { type: String, required: true, unique: true, index: true },
    usedDownloads: { type: Number, default: 0, min: 0 },
    userAgentHash: { type: String, default: '' },
    lastIpHash: { type: String, default: '' },
    linkedUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    lastDownloadAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const DownloadSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    visitorId: { type: String, default: null, index: true },
    url: { type: String, required: true },
    platform: { type: String, required: true },
    title: { type: String, required: true },
    channelName: { type: String, default: 'Unknown Creator' },
    thumbnailUrl: { type: String, default: '' },
    format: { type: String, enum: ['mp4', 'mp3'], required: true },
    quality: { type: String, required: true },
    fileSizeBytes: { type: Number, default: null },
    status: { type: String, enum: ['completed', 'failed', 'cancelled'], required: true },
  },
  { timestamps: true }
);
DownloadSchema.index({ createdAt: -1 });

const DownloadJobSchema = new Schema(
  {
    jobId: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    visitorId: { type: String, default: null, index: true },
    url: { type: String, required: true },
    platform: { type: String, required: true },
    title: { type: String, required: true },
    channelName: { type: String, default: 'Creator' },
    thumbnailUrl: { type: String, default: '' },
    format: { type: String, enum: ['mp4', 'mp3'], required: true },
    quality: { type: String, required: true },
    status: {
      type: String,
      enum: ['queued', 'analyzing', 'downloading', 'processing', 'finalizing', 'completed', 'failed', 'cancelled'],
      default: 'queued',
      index: true,
    },
    progress: { type: Number, default: 0, min: 0, max: 100 },
    speedText: { type: String, default: '0 B/s' },
    etaText: { type: String, default: '—' },
    fileSizeBytes: { type: Number, default: null },
    fileName: { type: String, default: null },
    filePath: { type: String, default: null },
    quotaCounted: { type: Boolean, default: false },
    errorMessage: { type: String, default: null },
    completedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 60 * 1000), index: { expires: 0 } },
  },
  { timestamps: true }
);

const DownloadHistorySchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    visitorId: { type: String, default: null, index: true },
    downloadId: { type: Schema.Types.ObjectId, ref: 'Download', default: null },
    url: { type: String, required: true },
    platform: { type: String, required: true },
    title: { type: String, required: true },
    channelName: { type: String, default: 'Creator' },
    thumbnailUrl: { type: String, default: '' },
    format: { type: String, enum: ['mp4', 'mp3'], required: true },
    quality: { type: String, required: true },
    fileSizeBytes: { type: Number, default: null },
    status: { type: String, enum: ['completed', 'failed', 'cancelled'], required: true },
  },
  { timestamps: true }
);
DownloadHistorySchema.index({ userId: 1, createdAt: -1 });
DownloadHistorySchema.index({ createdAt: -1, _id: -1 });

const PlanSchema = new Schema(
  {
    tier: { type: String, enum: ['free', 'premium', 'pro'], required: true, unique: true },
    name: { type: String, required: true },
    tagline: { type: String, required: true },
    monthlyPriceUsd: { type: Number, required: true, min: 0 },
    dailyDownloadLimit: { type: Number, required: true, min: 1 },
    maxQuality: { type: String, enum: ['360p', '480p', '720p', '1080p', '1440p', '2160p', 'best'], required: true },
    maxConcurrentDownloads: { type: Number, required: true, min: 1 },
    batchDownloadEnabled: { type: Boolean, default: false },
    playlistDownloadEnabled: { type: Boolean, default: false },
    adFree: { type: Boolean, default: false },
    reducedAds: { type: Boolean, default: false },
    priorityQueue: { type: Boolean, default: false },
    features: [{ type: String }],
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const SubscriptionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', default: null },
    tier: { type: String, enum: ['free', 'premium', 'pro'], default: 'free', required: true },
    status: { type: String, enum: ['active', 'canceled', 'past_due', 'pending_gateway'], default: 'active' },
    currentPeriodStart: { type: Date, default: Date.now },
    currentPeriodEnd: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
    cancelAtPeriodEnd: { type: Boolean, default: false },
    providerCustomerId: { type: String, default: null },
    providerSubscriptionId: { type: String, default: null },
  },
  { timestamps: true }
);

const AdvertisementSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    placement: {
      type: String,
      enum: ['header', 'homepage_banner', 'between_sections', 'sidebar', 'footer', 'user_dashboard'],
      required: true,
      index: true,
    },
    type: { type: String, enum: ['image', 'text', 'adsense'], required: true },
    imageUrl: { type: String, default: '' },
    targetUrl: { type: String, default: '' },
    ctaText: { type: String, default: 'Learn more' },
    dimensions: { type: String, default: '728x90' },
    adsenseSlotId: { type: String, default: '' },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    enabled: { type: Boolean, default: true, index: true },
    impressions: { type: Number, default: 0, min: 0 },
    clicks: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

const AdAnalyticsSchema = new Schema(
  {
    adId: { type: Schema.Types.ObjectId, ref: 'Advertisement', required: true, index: true },
    placement: { type: String, required: true },
    eventType: { type: String, enum: ['impression', 'click'], required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    visitorId: { type: String, default: null },
    dateKey: { type: String, default: () => new Date().toISOString().slice(0, 10), index: true },
  },
  { timestamps: true }
);
AdAnalyticsSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

const SystemSettingsSchema = new Schema(
  {
    singletonKey: { type: String, default: 'global', unique: true },
    anonymousDownloadLimit: { type: Number, default: 3, min: 0, max: 100 },
    freeUserDailyLimit: { type: Number, default: 15, min: 1, max: 1000 },
    maxConcurrentDownloads: { type: Number, default: 3, min: 1, max: 20 },
    maxAllowedGuestQuality: {
      type: String,
      enum: ['360p', '480p', '720p', '1080p', '1440p', '2160p', 'best'],
      default: '1080p',
    },
    maxAllowedFreeQuality: {
      type: String,
      enum: ['360p', '480p', '720p', '1080p', '1440p', '2160p', 'best'],
      default: '1080p',
    },
    adsEnabled: { type: Boolean, default: true },
    adModeOverride: {
      type: String,
      enum: ['environment', 'disabled', 'test', 'adsense'],
      default: 'environment',
    },
    adsenseAutoAdsEnabled: { type: Boolean, default: false },
    adPlacements: {
      home_top: { type: Boolean, default: true },
      home_sidebar: { type: Boolean, default: true },
      home_middle: { type: Boolean, default: true },
      home_bottom: { type: Boolean, default: true },
      privacy_bottom: { type: Boolean, default: true },
      terms_bottom: { type: Boolean, default: true },
    },
    paymentGatewayConfigured: { type: Boolean, default: false },
    cookieConsentRequired: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const RefreshTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sessionVersion: { type: Number, default: 0, min: 0 },
    tokenHash: { type: String, required: true, unique: true, index: true },
    revoked: { type: Boolean, default: false },
    userAgent: { type: String, default: '' },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true }
);

export type UserDoc = InferSchemaType<typeof UserSchema> & { _id: mongoose.Types.ObjectId; createdAt: Date };
export type AnonymousVisitorDoc = InferSchemaType<typeof AnonymousVisitorSchema> & { _id: mongoose.Types.ObjectId };
export type DownloadDoc = InferSchemaType<typeof DownloadSchema> & { _id: mongoose.Types.ObjectId; createdAt: Date };
export type DownloadJobDoc = InferSchemaType<typeof DownloadJobSchema> & { _id: mongoose.Types.ObjectId; createdAt: Date };
export type DownloadHistoryDoc = InferSchemaType<typeof DownloadHistorySchema> & { _id: mongoose.Types.ObjectId; createdAt: Date };
export type PlanDoc = InferSchemaType<typeof PlanSchema> & { _id: mongoose.Types.ObjectId };
export type SubscriptionDoc = InferSchemaType<typeof SubscriptionSchema> & { _id: mongoose.Types.ObjectId };
export type AdvertisementDoc = InferSchemaType<typeof AdvertisementSchema> & { _id: mongoose.Types.ObjectId };
export type AdAnalyticsDoc = InferSchemaType<typeof AdAnalyticsSchema> & { _id: mongoose.Types.ObjectId };
export type SystemSettingsDoc = InferSchemaType<typeof SystemSettingsSchema> & { _id: mongoose.Types.ObjectId };
export type RefreshTokenDoc = InferSchemaType<typeof RefreshTokenSchema> & { _id: mongoose.Types.ObjectId };

export const UserModel = mongoose.models.User || mongoose.model('User', UserSchema);
export const AnonymousVisitorModel =
  mongoose.models.AnonymousVisitor || mongoose.model('AnonymousVisitor', AnonymousVisitorSchema);
export const DownloadModel = mongoose.models.Download || mongoose.model('Download', DownloadSchema);
export const DownloadJobModel =
  mongoose.models.DownloadJob || mongoose.model('DownloadJob', DownloadJobSchema);
export const DownloadHistoryModel =
  mongoose.models.DownloadHistory || mongoose.model('DownloadHistory', DownloadHistorySchema);
export const PlanModel = mongoose.models.Plan || mongoose.model('Plan', PlanSchema);
export const SubscriptionModel =
  mongoose.models.Subscription || mongoose.model('Subscription', SubscriptionSchema);
export const AdvertisementModel =
  mongoose.models.Advertisement || mongoose.model('Advertisement', AdvertisementSchema);
export const AdAnalyticsModel =
  mongoose.models.AdAnalytics || mongoose.model('AdAnalytics', AdAnalyticsSchema);
export const SystemSettingsModel =
  mongoose.models.SystemSettings || mongoose.model('SystemSettings', SystemSettingsSchema);
export const RefreshTokenModel =
  mongoose.models.RefreshToken || mongoose.model('RefreshToken', RefreshTokenSchema);
