import { qualityRank } from '../../shared/downloaderLogic';
import type {
  DeploymentMode,
  EngineMode,
  HostingCapabilitiesInfo,
  QueueMode,
  VideoQuality,
} from '../../shared/types';

export interface CapabilityInput {
  deploymentMode: DeploymentMode;
  databaseMode: 'mongodb' | 'local-store';
  ytdlpReady: boolean;
  ffmpegReady: boolean;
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
    maxAllowedResolutionOnHost = '720p';
    limitations.push(
      'Render Free uses ephemeral disk storage; downloaded files are temporary and lost when instances sleep or redeploy.'
    );
    limitations.push(
      'Render Free spins down after 15 minutes of inactivity and enforces strict RAM (512 MB) and HTTP timeout ceilings.'
    );
    if (!input.ytdlpReady || !input.allowRenderFreeMedia) {
      mediaDownloadSupported = false;
      limitations.push(
        'Long-running yt-dlp/FFmpeg extraction is disabled on Render Free compatibility mode. Use local Windows mode or a Linux VPS worker for media file extraction.'
      );
    } else {
      limitations.push(
        'Render Free extraction is capped at 720p single files without batch/playlist queues to prevent OOM termination.'
      );
    }
  } else if (input.deploymentMode === 'vps') {
    if (!input.ytdlpReady) {
      mediaDownloadSupported = false;
      limitations.push(
        'yt-dlp binary not detected on VPS worker. Install yt-dlp and ffmpeg on your Linux VPS to enable media extraction.'
      );
    }
  } else {
    // local / local-windows mode
    if (!input.ytdlpReady && !input.ffmpegReady) {
      mediaDownloadSupported = false;
      limitations.push('Install yt-dlp and ffmpeg locally to extract media streams.');
    } else if (!input.ytdlpReady && input.ffmpegReady) {
      limitations.push(
        'Running with FFmpeg local preview packager because yt-dlp is not installed in PATH.'
      );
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
          ? 'Media file extraction is disabled on Render Free compatibility hosting because free instances lack persistent workers and terminate long-running yt-dlp/FFmpeg jobs. Metadata inspection, auth, quotas, history, ads, and admin controls remain active; deploy the worker on a Linux VPS or run locally on Windows to extract files.'
          : 'Media extraction binaries (yt-dlp/FFmpeg) are not installed on this worker.',
    };
  }

  if (caps.deploymentMode === 'render-free') {
    if (opts.isBatchOrPlaylist) {
      return {
        allowed: false,
        status: 422,
        reason:
          'Batch and playlist downloads are unsupported on Render Free due to memory and execution limits. Use a Linux VPS worker or local Windows mode.',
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
        reason: `Resolution ${opts.requestedQuality} exceeds the Render Free ceiling (${caps.maxAllowedResolutionOnHost}). Select ${caps.maxAllowedResolutionOnHost} or lower, or deploy a VPS worker.`,
      };
    }
  }

  return { allowed: true };
}
