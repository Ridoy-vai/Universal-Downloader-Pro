import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { Request } from 'express';
import type { DeploymentMode } from '../../shared/types';

const EPHEMERAL_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_COOKIE_SECRET = crypto.randomBytes(32).toString('hex');

function detectBinary(configuredPath: string | undefined, binaryName: string): string | null {
  const versionFlag = binaryName === 'ffmpeg' ? '-version' : '--version';
  if (configuredPath && configuredPath.trim()) {
    try {
      execFileSync(configuredPath.trim(), [versionFlag], { stdio: 'ignore', timeout: 10000 });
      return configuredPath.trim();
    } catch {
      return null;
    }
  }
  try {
    execFileSync(binaryName, [versionFlag], { stdio: 'ignore', timeout: 2000 });
    return binaryName;
  } catch {
    return null;
  }
}

function resolveDeploymentMode(): DeploymentMode {
  const raw = (process.env.DEPLOYMENT_MODE || '').trim().toLowerCase();
  if (raw === 'render-free' || raw === 'render') return 'render-free';
  if (raw === 'vps' || raw === 'production-vps') return 'vps';
  if (raw === 'local' || raw === 'local-windows' || raw === 'windows') return 'local';
  if (process.env.RENDER === 'true') return 'render-free';
  return 'local';
}

const deploymentMode = resolveDeploymentMode();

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
  JOB_TIMEOUT_MS:
    Number(process.env.JOB_TIMEOUT_MS) ||
    (deploymentMode === 'render-free' ? 90_000 : 1_800_000),
  MAX_FILE_SIZE_MB:
    Number(process.env.MAX_FILE_SIZE_MB) ||
    (deploymentMode === 'render-free' ? 100 : 2048),
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET?.trim() || EPHEMERAL_ACCESS_SECRET,
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET?.trim() || EPHEMERAL_REFRESH_SECRET,
  COOKIE_HMAC_SECRET: process.env.COOKIE_HMAC_SECRET?.trim() || EPHEMERAL_COOKIE_SECRET,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID?.trim() || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET?.trim() || '',
  RESEND_API_KEY: process.env.RESEND_API_KEY?.trim() || '',
  EMAIL_FROM: process.env.EMAIL_FROM?.trim() || '',
  ADSENSE_CLIENT_ID: process.env.VITE_ADSENSE_CLIENT_ID?.trim() || '',
  DOWNLOADS_DIR: path.resolve(process.cwd(), 'server', 'downloads'),
  DATA_DIR: path.resolve(process.cwd(), '.data'),
  YTDLP_BIN: detectBinary(process.env.YTDLP_PATH, 'yt-dlp'),
  FFMPEG_BIN: detectBinary(process.env.FFMPEG_PATH, 'ffmpeg'),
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
