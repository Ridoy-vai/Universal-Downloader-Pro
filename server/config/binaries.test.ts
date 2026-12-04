import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getExecutableName,
  resolveBinary,
  resolveFfprobeBinary,
  type BinaryProbe,
} from './binaries';

test('default executable discovery uses platform-native names and PATH lookup', () => {
  const attempted: string[] = [];
  const probe: BinaryProbe = (executablePath) => {
    attempted.push(executablePath);
    return 'version 1.2.3';
  };

  const windows = resolveBinary(undefined, 'yt-dlp', 'win32', probe);
  const linux = resolveBinary(undefined, 'yt-dlp', 'linux', probe);

  assert.equal(getExecutableName('ffmpeg', 'win32'), 'ffmpeg.exe');
  assert.equal(getExecutableName('ffprobe', 'linux'), 'ffprobe');
  assert.equal(windows.executablePath, 'yt-dlp.exe');
  assert.equal(linux.executablePath, 'yt-dlp');
  assert.deepEqual(attempted, ['yt-dlp.exe', 'yt-dlp']);
});

test('configured paths take precedence and invalid configured paths fail closed', () => {
  const attempted: string[] = [];
  const probe: BinaryProbe = (executablePath) => {
    attempted.push(executablePath);
    if (executablePath.includes('missing')) throw new Error('not found');
    return 'yt-dlp 2026.11.23';
  };

  const configured = resolveBinary(
    'C:\\tools\\yt-dlp.exe',
    'yt-dlp',
    'win32',
    probe
  );
  const missing = resolveBinary(
    'C:\\missing\\yt-dlp.exe',
    'yt-dlp',
    'win32',
    probe
  );

  assert.equal(configured.executablePath, 'C:\\tools\\yt-dlp.exe');
  assert.equal(configured.configured, true);
  assert.equal(configured.version, 'yt-dlp 2026.11.23');
  assert.equal(missing.executablePath, null);
  assert.match(missing.error || '', /Configured executable/);
  assert.deepEqual(attempted, [
    'C:\\tools\\yt-dlp.exe',
    'C:\\missing\\yt-dlp.exe',
  ]);
});

test('FFprobe discovery prefers a sibling of configured FFmpeg, then falls back to PATH', () => {
  const attempted: string[] = [];
  const probe: BinaryProbe = (executablePath) => {
    attempted.push(executablePath);
    if (executablePath === 'C:\\ffmpeg\\bin\\ffprobe.exe') {
      return 'ffprobe version 7.0';
    }
    if (executablePath === '/opt/ffmpeg/bin/ffprobe') {
      throw new Error('missing sibling');
    }
    return 'ffprobe version 7.0';
  };

  const windows = resolveFfprobeBinary(
    undefined,
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    'win32',
    probe
  );
  const linux = resolveFfprobeBinary(
    undefined,
    '/opt/ffmpeg/bin/ffmpeg',
    'linux',
    probe
  );

  assert.equal(windows.executablePath, 'C:\\ffmpeg\\bin\\ffprobe.exe');
  assert.equal(linux.executablePath, 'ffprobe');
  assert.deepEqual(attempted, [
    'C:\\ffmpeg\\bin\\ffprobe.exe',
    '/opt/ffmpeg/bin/ffprobe',
    'ffprobe',
  ]);
});
