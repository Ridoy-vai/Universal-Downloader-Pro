import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRemainingQuota,
  detectPlatform,
  filterFormatsByMaxQuality,
  formatBytes,
  formatDuration,
  isPlaylistUrl,
  parseBatchUrls,
} from './downloaderLogic';
import type { FormatOption } from './types';

test('detectPlatform recognizes supported public media domains', () => {
  assert.equal(detectPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'YouTube');
  assert.equal(detectPlatform('https://youtu.be/dQw4w9WgXcQ'), 'YouTube');
  assert.equal(detectPlatform('https://vimeo.com/76979871'), 'Vimeo');
  assert.equal(detectPlatform('https://x.com/user/status/12345'), 'Twitter / X');
  assert.equal(detectPlatform('https://www.tiktok.com/@creator/video/12345'), 'TikTok');
  assert.equal(detectPlatform('https://www.instagram.com/reel/abc/'), 'Instagram');
  assert.equal(detectPlatform('https://www.reddit.com/r/videos/comments/abc/title/'), 'Reddit');
  assert.equal(detectPlatform('https://example.org/video.mp4'), 'Public Web Media');
});

test('isPlaylistUrl detects YouTube, Vimeo, and SoundCloud playlists', () => {
  assert.equal(isPlaylistUrl('https://www.youtube.com/watch?v=abc&list=PL123'), true);
  assert.equal(isPlaylistUrl('https://www.youtube.com/playlist?list=PL123'), true);
  assert.equal(isPlaylistUrl('https://www.youtube.com/watch?v=abc'), false);
  assert.equal(isPlaylistUrl('https://soundcloud.com/artist/sets/album'), true);
});

test('parseBatchUrls extracts unique valid http/https URLs up to cap', () => {
  const raw = `
    https://youtube.com/watch?v=1
    not-a-url
    ftp://example.com/file
    https://youtube.com/watch?v=1
    https://vimeo.com/12345
  `;
  const parsed = parseBatchUrls(raw, 10);
  assert.deepEqual(parsed, [
    'https://youtube.com/watch?v=1',
    'https://vimeo.com/12345',
  ]);
});

test('computeRemainingQuota enforces exact 3-download anonymous progression', () => {
  assert.deepEqual(computeRemainingQuota(0, 3), {
    used: 0,
    limit: 3,
    remaining: 3,
    limitReached: false,
    label: '3/3',
  });
  assert.deepEqual(computeRemainingQuota(1, 3), {
    used: 1,
    limit: 3,
    remaining: 2,
    limitReached: false,
    label: '2/3',
  });
  assert.deepEqual(computeRemainingQuota(3, 3), {
    used: 3,
    limit: 3,
    remaining: 0,
    limitReached: true,
    label: '0/3',
  });
  assert.deepEqual(computeRemainingQuota(5, 3), {
    used: 5,
    limit: 3,
    remaining: 0,
    limitReached: true,
    label: '0/3',
  });
});

test('filterFormatsByMaxQuality restricts video formats above ceiling while keeping audio', () => {
  const sampleFormats: FormatOption[] = [
    { formatId: '360', quality: '360p', type: 'video', ext: 'mp4', filesizeBytes: 1000, label: '360p MP4' },
    { formatId: '720', quality: '720p', type: 'video', ext: 'mp4', filesizeBytes: 2000, label: '720p MP4' },
    { formatId: '1080', quality: '1080p', type: 'video', ext: 'mp4', filesizeBytes: 3000, label: '1080p MP4' },
    { formatId: '2160', quality: '2160p', type: 'video', ext: 'mp4', filesizeBytes: 9000, label: '2160p MP4' },
    { formatId: 'mp3', quality: '320kbps', type: 'audio', ext: 'mp3', filesizeBytes: 500, label: '320kbps MP3' },
  ];
  const filtered = filterFormatsByMaxQuality(sampleFormats, '1080p');
  assert.deepEqual(
    filtered.map((f) => f.formatId),
    ['360', '720', '1080', 'mp3']
  );
});

test('formatBytes and formatDuration render readable tabular strings', () => {
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1048576 * 12.5), '12.5 MB');
  assert.equal(formatBytes(null), '—');
  assert.equal(formatDuration(212), '3:32');
  assert.equal(formatDuration(3665), '1:01:05');
});
