import { qualityRank } from '../../shared/downloaderLogic';
import type {
  DeploymentMode,
  EngineMode,
  HostingCapabilitiesInfo,
  QueueMode,
  VideoQuality,
} from '../../shared/types';

export const RENDER_FREE_LIMITS = {
  jobTimeoutMs: 90_000,
  maxFileSizeMb: 50,
  maxTemporaryStorageMb: 150,
  maxConcurrentJobs: 1,
  maxActiveJobs: 1,
  maxTemporaryFileTtlMinutes: 15,
  maxCleanupIntervalMinutes: 2,
  maxResolution: '480p' as const,
};

export function clampRenderFreeResourceLimits(configured: {
  jobTimeoutMs: number;
  maxFileSizeMb: number;
  temporaryFileTtlMinutes: number;
  cleanupIntervalMinutes: number;
}) {
  return {
    jobTimeoutMs: Math.min(configured.jobTimeoutMs, RENDER_FREE_LIMITS.jobTimeoutMs),
    maxFileSizeMb: Math.min(configured.maxFileSizeMb, RENDER_FREE_LIMITS.maxFileSizeMb),
    temporaryFileTtlMinutes: Math.min(
      configured.temporaryFileTtlMinutes,
      RENDER_FREE_LIMITS.maxTemporaryFileTtlMinutes
    ),
    cleanupIntervalMinutes: Math.min(
      configured.cleanupIntervalMinutes,
      RENDER_FREE_LIMITS.maxCleanupIntervalMinutes
    ),
  };
}

export function getMaxConcurrentJobs(deploymentMode: DeploymentMode): number {
  return deploymentMode === 'render-free' ? RENDER_FREE_LIMITS.maxConcurrentJobs : 2;
}

export interface CapabilityInput {
  deploymentMode: DeploymentMode;
  databaseMode: 'mongodb' | 'local-store';
  ytdlpReady: boolean;
  ffmpegReady: boolean;
  ffprobeReady?: boolean;
  redisConfigured: boolean;
  redisCompatible: boolean;
  redisStatusMessage: string;
  workerSeparated: boolean;
  allowRenderFreeMedia: boolean;
}

export function resolveEngineMode(input: {
  deploymentMode: DeploymentMode;
  ytdlpReady: boolean;
  ffmpegReady: boolean;
}): EngineMode {
  if (input.ytdlpReady) return 'yt-dlp';
  if (input.deploymentMode === 'local' && input.ffmpegReady) {
    return 'ffmpeg-preview';
  }
  return 'metadata-only';
}

export function resolveQueueMode(input: {
  redisConfigured: boolean;
  redisCompatible: boolean;
  workerSeparated: boolean;
  databaseMode: 'mongodb' | 'local-store';
}): QueueMode {
  if (input.redisConfigured && input.redisCompatible) {
    return 'bullmq-redis';
  }
  if (input.workerSeparated && input.databaseMode === 'mongodb') {
    return 'mongodb-poll';
  }
  return 'embedded-async';
}

export function evaluateHostingCapabilities(input: CapabilityInput): HostingCapabilitiesInfo {
  const ffprobeReady = input.ffprobeReady ?? input.ffmpegReady;
  const mediaToolsReady = input.ytdlpReady && input.ffmpegReady && ffprobeReady;
  const engineMode = resolveEngineMode({
    deploymentMode: input.deploymentMode,
    ytdlpReady: input.ytdlpReady,
    ffmpegReady: input.ffmpegReady,
  });

  const queueMode = resolveQueueMode({
    redisConfigured: input.redisConfigured,
    redisCompatible: input.redisCompatible,
    workerSeparated: input.workerSeparated,
    databaseMode: input.databaseMode,
  });

  const limitations: string[] = [];
  let mediaDownloadSupported = true;
  let maxAllowedResolutionOnHost: VideoQuality = 'best';

  if (input.deploymentMode === 'render-free') {
    maxAllowedResolutionOnHost = RENDER_FREE_LIMITS.maxResolution;
    limitations.push(
      'Render Free uses ephemeral disk storage; downloaded files are temporary and lost when instances sleep or redeploy.'
    );
    limitations.push(
      'Render Free spins down after 15 minutes of inactivity and enforces strict RAM (512 MB) and HTTP timeout ceilings.'
    );
    if (!mediaToolsReady || !input.allowRenderFreeMedia) {
      mediaDownloadSupported = false;
      limitations.push(
        'Media extraction requires yt-dlp, FFmpeg, FFprobe, and ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE=true. Render Free can restart or spin down at any time.'
      );
    } else {
      limitations.push(
        `Render Free extraction is restricted to one active job, single files up to ${RENDER_FREE_LIMITS.maxFileSizeMb} MB, ${RENDER_FREE_LIMITS.maxResolution} maximum, and ${Math.floor(RENDER_FREE_LIMITS.jobTimeoutMs / 1000)} seconds. Batch/playlist downloads are disabled. Filesystem and process lifetime are not guaranteed.`
      );
    }
  } else if (input.deploymentMode === 'render') {
    if (!mediaToolsReady) {
      mediaDownloadSupported = false;
      limitations.push(
        'Render media extraction requires yt-dlp, FFmpeg, and FFprobe to be available at startup.'
      );
    }
    limitations.push(
      'Render uses an ephemeral filesystem for temporary media; restarts or redeploys can interrupt active jobs. Keep the API and embedded worker on one service so temporary files can be delivered.'
    );
  } else if (input.deploymentMode === 'vps') {
    if (!mediaToolsReady) {
      mediaDownloadSupported = false;
      limitations.push(
        'yt-dlp, FFmpeg, and FFprobe must all be available on the VPS worker to enable media extraction.'
      );
    }
  } else {
    // local / local-windows mode
    if (!input.ytdlpReady && !input.ffmpegReady) {
      mediaDownloadSupported = false;
      limitations.push('Install yt-dlp and ffmpeg locally to extract media streams.');
    } else if (input.ytdlpReady && !mediaToolsReady) {
      mediaDownloadSupported = false;
      limitations.push(
        'yt-dlp, FFmpeg, and FFprobe must all be available locally before media downloads can start.'
      );
    } else if (!input.ytdlpReady && input.ffmpegReady && ffprobeReady) {
      limitations.push(
        'Running with FFmpeg local preview packager because yt-dlp is not installed in PATH.'
      );
    } else if (!ffprobeReady) {
      mediaDownloadSupported = false;
      limitations.push('FFprobe is required to validate completed media files.');
    }
  }

  if (input.databaseMode === 'local-store') {
    limitations.push(
      'Using local file store (.data/store.json). Set MONGODB_URI to connect MongoDB Atlas for multi-instance persistence.'
    );
  }

  if (input.redisConfigured && !input.redisCompatible) {
    limitations.push(`Redis queue disabled: ${input.redisStatusMessage}`);
  }

  return {
    ok: true,
    deploymentMode: input.deploymentMode,
    databaseMode: input.databaseMode,
    queueMode,
    workerSeparated: input.workerSeparated,
    redisConfigured: input.redisConfigured,
    redisCompatible: input.redisCompatible,
    redisStatusMessage: input.redisStatusMessage,
    engineMode,
    ytdlpReady: input.ytdlpReady,
    ffmpegReady: input.ffmpegReady,
    ffprobeReady,
    mediaDownloadSupported,
    ephemeralStorageOnly: input.deploymentMode !== 'vps',
    maxAllowedResolutionOnHost,
    limitations,
  };
}

export function checkDownloadAllowedOnHost(
  caps: HostingCapabilitiesInfo,
  opts: { isBatchOrPlaylist: boolean; requestedQuality: string; format: 'mp4' | 'mp3' }
): { allowed: true } | { allowed: false; status: number; reason: string } {
  if (!caps.mediaDownloadSupported) {
    return {
      allowed: false,
      status: 503,
      reason:
        caps.deploymentMode === 'render-free'
          ? 'Media extraction is not enabled on this Render Free instance. Confirm yt-dlp, FFmpeg, and FFprobe are available and set ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE=true to opt in to the strict Free-tier limits.'
          : 'Required media executables (yt-dlp, FFmpeg, and FFprobe) are unavailable on this worker.',
    };
  }

  if (caps.deploymentMode === 'render-free') {
    if (opts.isBatchOrPlaylist) {
      return {
        allowed: false,
        status: 422,
        reason: 'Batch and playlist downloads are disabled on Render Free. Start one individual media download instead.',
      };
    }
    if (
      opts.format === 'mp4' &&
      (opts.requestedQuality === 'best' ||
        qualityRank(opts.requestedQuality as VideoQuality) >
          qualityRank(caps.maxAllowedResolutionOnHost))
    ) {
      return {
        allowed: false,
        status: 422,
        reason: `Resolution ${opts.requestedQuality} exceeds the Render Free ceiling (${caps.maxAllowedResolutionOnHost}). Select ${caps.maxAllowedResolutionOnHost} or lower.`,
      };
    }
  }

  return { allowed: true };
}
