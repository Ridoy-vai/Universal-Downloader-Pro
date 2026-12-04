export type UserRole = 'user' | 'admin';
export type UserStatus = 'active' | 'blocked';
export type PlanTier = 'free' | 'premium' | 'pro';
export type VideoQuality = '360p' | '480p' | '720p' | '1080p' | '1440p' | '2160p' | 'best';
export type AudioQuality = '128kbps' | '192kbps' | '256kbps' | '320kbps';
export type MediaFormat = 'mp4' | 'mp3';

export type DownloadStatus =
  | 'queued'
  | 'analyzing'
  | 'downloading'
  | 'processing'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type AdPlacement =
  | 'header'
  | 'homepage_banner'
  | 'between_sections'
  | 'sidebar'
  | 'footer'
  | 'user_dashboard';

export type AdSlotPlacement =
  | 'home_top'
  | 'home_sidebar'
  | 'home_middle'
  | 'home_bottom'
  | 'privacy_bottom'
  | 'terms_bottom';

export type AdMode = 'disabled' | 'test' | 'adsense';
export type AdModeOverride = 'environment' | AdMode;

export type AdType = 'image' | 'text' | 'adsense';

export interface PublicUser {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  planTier: PlanTier;
  dailyDownloadsUsed: number;
  dailyDownloadLimit: number;
  totalDownloads: number;
  avatarUrl?: string;
  createdAt: string;
}

export interface AnonymousQuotaInfo {
  visitorId: string;
  usedDownloads: number;
  maxDownloads: number;
  remainingDownloads: number;
  limitReached: boolean;
}

export interface QuotaSummary {
  isAuthenticated: boolean;
  used: number;
  limit: number;
  remaining: number;
  limitReached: boolean;
  label: string;
  planTier: PlanTier | 'anonymous';
  maxAllowedQuality: VideoQuality;
  adFree: boolean;
  reducedAds: boolean;
  canBatchDownload: boolean;
}

export interface FormatOption {
  formatId: string;
  quality: VideoQuality | AudioQuality;
  type: 'video' | 'audio';
  ext: 'mp4' | 'mp3';
  filesizeBytes: number | null;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  label: string;
}

export interface PlaylistEntry {
  index: number;
  id: string;
  title: string;
  url: string;
  durationSeconds: number | null;
  thumbnailUrl: string;
}

export interface MediaMetadata {
  url: string;
  platform: string;
  title: string;
  channelName: string;
  durationSeconds: number | null;
  thumbnailUrl: string;
  isPlaylist: boolean;
  playlistTitle?: string;
  playlistCount?: number;
  playlistEntries?: PlaylistEntry[];
  availableVideoFormats: FormatOption[];
  availableAudioFormats: FormatOption[];
  engineMode: EngineMode;
}

export interface DownloadJobDTO {
  id: string;
  url: string;
  platform: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  format: MediaFormat;
  quality: string;
  status: DownloadStatus;
  progress: number;
  speedText: string;
  etaText: string;
  fileSizeBytes: number | null;
  fileName: string | null;
  downloadReady: boolean;
  fileExpired?: boolean;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DownloadHistoryDTO {
  id: string;
  url: string;
  platform: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  format: MediaFormat;
  quality: string;
  fileSizeBytes: number | null;
  status: 'completed' | 'failed' | 'cancelled';
  createdAt: string;
}

export interface PlanDTO {
  id: string;
  tier: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUsd: number;
  dailyDownloadLimit: number;
  maxQuality: VideoQuality;
  maxConcurrentDownloads: number;
  batchDownloadEnabled: boolean;
  playlistDownloadEnabled: boolean;
  adFree: boolean;
  reducedAds: boolean;
  priorityQueue: boolean;
  features: string[];
  active: boolean;
}

export interface AdvertisementDTO {
  id: string;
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
  impressions: number;
  clicks: number;
}

export interface SystemSettingsDTO {
  anonymousDownloadLimit: number;
  freeUserDailyLimit: number;
  maxConcurrentDownloads: number;
  maxAllowedGuestQuality: VideoQuality;
  maxAllowedFreeQuality: VideoQuality;
  adsEnabled: boolean;
  adModeOverride: AdModeOverride;
  adsenseAutoAdsEnabled: boolean;
  adPlacements: Record<AdSlotPlacement, boolean>;
  paymentGatewayConfigured: boolean;
  cookieConsentRequired: boolean;
}

export type DeploymentMode = 'local' | 'render-free' | 'render' | 'vps';
export type QueueMode = 'bullmq-redis' | 'mongodb-poll' | 'embedded-async';
export type EngineMode = 'yt-dlp' | 'ffmpeg-preview' | 'metadata-only';

export interface RuntimeExecutableStatus {
  available: boolean;
  version: string | null;
  configured: boolean;
  error: string | null;
}

export interface RuntimeCookiesStatus {
  configured: boolean;
  available: boolean;
  error: string | null;
}

export interface RuntimeToolStatus {
  platform: string;
  nodeVersion: string;
  ytDlp: RuntimeExecutableStatus;
  ytDlpCookies?: RuntimeCookiesStatus;
  ffmpeg: RuntimeExecutableStatus;
  ffprobe: RuntimeExecutableStatus;
}

export interface HostingCapabilitiesInfo {
  ok: boolean;
  deploymentMode: DeploymentMode;
  databaseMode: 'mongodb' | 'local-store';
  queueMode: QueueMode;
  workerSeparated: boolean;
  redisConfigured: boolean;
  redisCompatible: boolean;
  redisStatusMessage: string;
  engineMode: EngineMode;
  ytdlpReady: boolean;
  ffmpegReady: boolean;
  ffprobeReady: boolean;
  runtimeTools?: RuntimeToolStatus;
  mediaDownloadSupported: boolean;
  ephemeralStorageOnly: boolean;
  maxAllowedResolutionOnHost: VideoQuality;
  limitations: string[];
}

export interface AdminOverviewStats {
  totalUsers: number;
  activeUsers: number;
  totalAnonymousVisitors: number;
  totalDownloads: number;
  dailyDownloads: number;
  failedDownloads: number;
  activeJobs: number;
  engineMode: EngineMode;
  databaseMode: 'mongodb' | 'local-store';
  deploymentMode: DeploymentMode;
  queueMode: QueueMode;
}
