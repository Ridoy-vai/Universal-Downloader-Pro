import type { FormatOption, VideoQuality } from './types';

export const QUALITY_ORDER: VideoQuality[] = [
  '360p',
  '480p',
  '720p',
  '1080p',
  '1440p',
  '2160p',
  'best',
];

export const SUPPORTED_PLATFORMS = [
  { id: 'youtube', name: 'YouTube', domains: ['youtube.com', 'youtu.be', 'music.youtube.com'] },
  { id: 'facebook', name: 'Facebook', domains: ['facebook.com', 'fb.watch', 'm.facebook.com'] },
  { id: 'instagram', name: 'Instagram', domains: ['instagram.com', 'www.instagram.com'] },
  { id: 'tiktok', name: 'TikTok', domains: ['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'] },
  { id: 'twitter', name: 'Twitter / X', domains: ['twitter.com', 'x.com', 't.co'] },
  { id: 'reddit', name: 'Reddit', domains: ['reddit.com', 'v.redd.it', 'old.reddit.com'] },
  { id: 'vimeo', name: 'Vimeo', domains: ['vimeo.com', 'player.vimeo.com'] },
  { id: 'dailymotion', name: 'Dailymotion', domains: ['dailymotion.com', 'dai.ly'] },
  { id: 'soundcloud', name: 'SoundCloud', domains: ['soundcloud.com'] },
  { id: 'twitch', name: 'Twitch', domains: ['twitch.tv', 'clips.twitch.tv'] },
] as const;

export const MAX_DOWNLOAD_URL_LENGTH = 2000;
export const MAX_DOWNLOAD_TITLE_LENGTH = 5000;

export function detectPlatform(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    for (const platform of SUPPORTED_PLATFORMS) {
      if (platform.domains.some((d) => host === d || host.endsWith('.' + d))) {
        return platform.name;
      }
    }
    return 'Public Web Media';
  } catch {
    return 'Unknown';
  }
}

export function isPlaylistUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      return parsed.searchParams.has('list') || parsed.pathname.startsWith('/playlist');
    }
    if (host.includes('vimeo.com')) {
      return parsed.pathname.includes('/showcase/') || parsed.pathname.includes('/album/');
    }
    if (host.includes('soundcloud.com')) {
      return parsed.pathname.includes('/sets/');
    }
    return false;
  } catch {
    return false;
  }
}

export function parseBatchUrls(input: string, maxUrls = 15): string[] {
  const lines = input
    .split(/[\n,\s]+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const candidate of lines) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      const normalized = parsed.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        unique.push(normalized);
      }
    } catch {
      // Ignore malformed lines
    }
    if (unique.length >= maxUrls) break;
  }
  return unique;
}

export function qualityRank(q: VideoQuality): number {
  const idx = QUALITY_ORDER.indexOf(q);
  return idx === -1 ? 0 : idx;
}

export function filterFormatsByMaxQuality(
  formats: FormatOption[],
  maxQuality: VideoQuality
): FormatOption[] {
  if (maxQuality === 'best') return formats;
  const maxRank = qualityRank(maxQuality);
  return formats.filter((fmt) => {
    if (fmt.type === 'audio') return true;
    const q = fmt.quality as VideoQuality;
    if (q === 'best') return true;
    return qualityRank(q) <= maxRank;
  });
}

export function computeRemainingQuota(used: number, limit: number) {
  const safeLimit = Math.max(0, limit);
  const safeUsed = Math.max(0, used);
  const remaining = Math.max(0, safeLimit - safeUsed);
  return {
    used: safeUsed,
    limit: safeLimit,
    remaining,
    limitReached: remaining === 0,
    label: `${remaining}/${safeLimit}`,
  };
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  return `${value.toFixed(unitIdx === 0 ? 0 : 1)} ${units[unitIdx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
