import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { Request } from 'express';
import type { DeploymentMode } from '../../shared/types';
import { resolveBinary, resolveFfprobeBinary, resolveYtDlpCookies } from './binaries';
import {
  clampRenderFreeResourceLimits,
  RENDER_FREE_LIMITS,
} from './capabilities';

const EPHEMERAL_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_COOKIE_SECRET = crypto.randomBytes(32).toString('hex');

export function resolveDeploymentMode(
  configuredMode = process.env.DEPLOYMENT_MODE || '',
  renderIndicator = process.env.RENDER
): DeploymentMode {
  const raw = configuredMode.trim().toLowerCase();
  if (raw === 'render-free') return 'render-free';
  if (raw === 'render') return 'render-free';
  if (raw === 'render-paid' || raw === 'render-production') return 'render';
  if (raw === 'vps' || raw === 'production-vps') return 'vps';
  if (raw === 'local' || raw === 'local-windows' || raw === 'windows') return 'local';
  if (renderIndicator === 'true') return 'render-free';
  return 'local';
}

const ytdlpResolution = resolveBinary(
  process.env.YTDLP_PATH,
  'yt-dlp',
  process.platform
);
const ffmpegResolution = resolveBinary(
  process.env.FFMPEG_PATH,
  'ffmpeg',
  process.platform
);
const ffprobeResolution = resolveFfprobeBinary(
  process.env.FFPROBE_PATH,
  ffmpegResolution.executablePath,
  process.platform
);
const ytdlpCookiesResolution = resolveYtDlpCookies(process.env.YTDLP_COOKIES_PATH);

export const RUNTIME_TOOL_STATUS = {
  platform: process.platform,
  nodeVersion: process.version,
  ytDlp: {
    available: Boolean(ytdlpResolution.executablePath),
    version: ytdlpResolution.version,
    configured: ytdlpResolution.configured,
    error: ytdlpResolution.error,
  },
  ytDlpCookies: {
    configured: ytdlpCookiesResolution.configured,
    available: Boolean(ytdlpCookiesResolution.cookiesPath),
    error: ytdlpCookiesResolution.error,
  },
  ffmpeg: {
    available: Boolean(ffmpegResolution.executablePath),
    version: ffmpegResolution.version,
    configured: ffmpegResolution.configured,
    error: ffmpegResolution.error,
  },
  ffprobe: {
    available: Boolean(ffprobeResolution.executablePath),
    version: ffprobeResolution.version,
    configured: ffprobeResolution.configured,
    error: ffprobeResolution.error,
  },
};

const deploymentMode = resolveDeploymentMode();
function readPositiveInteger(name: string, defaultValue: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return defaultValue;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

const configuredJobTimeoutMs = readPositiveInteger(
  'JOB_TIMEOUT_MS',
  deploymentMode === 'render-free' ? RENDER_FREE_LIMITS.jobTimeoutMs : 1_800_000
);
const configuredMaxFileSizeMb = readPositiveInteger(
  'MAX_FILE_SIZE_MB',
  deploymentMode === 'render-free' ? RENDER_FREE_LIMITS.maxFileSizeMb : 2048
);
const configuredTemporaryDownloadTtlMinutes = readPositiveInteger(
  'TEMP_DOWNLOAD_TTL_MINUTES',
  30
);
const configuredTemporaryDownloadCleanupMinutes = readPositiveInteger(
  'TEMP_DOWNLOAD_CLEANUP_INTERVAL_MINUTES',
  5
);
const renderFreeLimits =
  deploymentMode === 'render-free'
    ? clampRenderFreeResourceLimits({
        jobTimeoutMs: configuredJobTimeoutMs,
        maxFileSizeMb: configuredMaxFileSizeMb,
        temporaryFileTtlMinutes: configuredTemporaryDownloadTtlMinutes,
        cleanupIntervalMinutes: configuredTemporaryDownloadCleanupMinutes,
      })
    : null;
const jobTimeoutMs = renderFreeLimits?.jobTimeoutMs ?? configuredJobTimeoutMs;
const maxFileSizeMb = renderFreeLimits?.maxFileSizeMb ?? configuredMaxFileSizeMb;
const applicationRoot = path.resolve(process.cwd());
const dataDirectory = path.resolve(applicationRoot, '.data');
const temporaryDownloadsDirectory = path.resolve(
  process.env.TEMP_DOWNLOADS_DIR ||
    path.join(os.tmpdir(), 'universal-downloader-pro', 'downloads')
);
function isWithinDirectory(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === '' ||
    (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}
if (
  isWithinDirectory(applicationRoot, temporaryDownloadsDirectory) ||
  isWithinDirectory(dataDirectory, temporaryDownloadsDirectory)
) {
  throw new Error('TEMP_DOWNLOADS_DIR must be outside application source and persistent data directories.');
}
const temporaryDownloadTtlMinutes =
  renderFreeLimits?.temporaryFileTtlMinutes ?? configuredTemporaryDownloadTtlMinutes;
const temporaryDownloadCleanupMinutes =
  renderFreeLimits?.cleanupIntervalMinutes ?? configuredTemporaryDownloadCleanupMinutes;

export const ENV = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: Number(process.env.PORT || 3000),
  APP_URL: process.env.APP_URL || 'http://localhost:3000',
  FRONTEND_URL: process.env.FRONTEND_URL?.trim() || '',
  DEPLOYMENT_MODE: deploymentMode,
  WORKER_MODE:
    (process.env.WORKER_MODE || '').trim().toLowerCase() === 'separate' ||
    deploymentMode === 'vps'
      ? ('separate' as const)
      : ('embedded' as const),
  MONGODB_URI: process.env.MONGODB_URI?.trim() || '',
  REDIS_URL: process.env.REDIS_URL?.trim() || '',
  REDIS_QUEUE_ENABLED: process.env.REDIS_QUEUE_ENABLED !== 'false' && Boolean(process.env.REDIS_URL?.trim()),
  ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE: process.env.ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE === 'true',
  JOB_TIMEOUT_MS: jobTimeoutMs,
  MAX_FILE_SIZE_MB: maxFileSizeMb,
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET?.trim() || EPHEMERAL_ACCESS_SECRET,
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET?.trim() || EPHEMERAL_REFRESH_SECRET,
  COOKIE_HMAC_SECRET: process.env.COOKIE_HMAC_SECRET?.trim() || EPHEMERAL_COOKIE_SECRET,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID?.trim() || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET?.trim() || '',
  RESEND_API_KEY: process.env.RESEND_API_KEY?.trim() || '',
  EMAIL_FROM: process.env.EMAIL_FROM?.trim() || '',
  DOWNLOADS_DIR: path.resolve(
    temporaryDownloadsDirectory
  ),
  TEMP_DOWNLOAD_TTL_MS: temporaryDownloadTtlMinutes * 60 * 1000,
  TEMP_DOWNLOAD_CLEANUP_INTERVAL_MS: temporaryDownloadCleanupMinutes * 60 * 1000,
  DATA_DIR: path.resolve(process.cwd(), '.data'),
  YTDLP_BIN: ytdlpResolution.executablePath,
  YTDLP_COOKIES_PATH: process.env.YTDLP_COOKIES_PATH?.trim() || '',
  FFMPEG_BIN: ffmpegResolution.executablePath,
  FFPROBE_BIN: ffprobeResolution.executablePath,
};

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export function getCookieOptions(req: Request, maxAgeMs: number) {
  const https = isHttpsRequest(req);
  if (https) {
    return {
      httpOnly: true,
      secure: true,
      sameSite: 'none' as const,
      partitioned: true,
      maxAge: maxAgeMs,
      path: '/',
    };
  }
  return {
    httpOnly: true,
    secure: false,
    sameSite: 'lax' as const,
    maxAge: maxAgeMs,
    path: '/',
  };
}
