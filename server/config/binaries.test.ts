import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getExecutableName,
  resolveBinary,
  resolveFfprobeBinary,
  resolveYtDlpCookies,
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

test('resolveYtDlpCookies handles unset, valid, missing, directory, empty, and binary paths without leaking paths', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-cookies-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const unset = resolveYtDlpCookies(undefined);
  assert.deepEqual(unset, { cookiesPath: null, configured: false, error: null });

  const blank = resolveYtDlpCookies('   ');
  assert.deepEqual(blank, { cookiesPath: null, configured: false, error: null });

  const validFile = path.join(dir, 'cookies.txt');
  fs.writeFileSync(validFile, '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1999999999\tTEST\tsecret-cookie-val\n');
  const valid = resolveYtDlpCookies(validFile);
  assert.equal(valid.configured, true);
  assert.equal(valid.cookiesPath, path.resolve(validFile));
  assert.equal(valid.error, null);

  const missingPath = path.join(dir, 'missing-secret-cookies.txt');
  const missing = resolveYtDlpCookies(missingPath);
  assert.equal(missing.configured, true);
  assert.equal(missing.cookiesPath, null);
  assert.match(missing.error || '', /does not exist/i);
  assert.equal(missing.error?.includes('missing-secret-cookies.txt'), false);

  const directoryResult = resolveYtDlpCookies(dir);
  assert.equal(directoryResult.configured, true);
  assert.equal(directoryResult.cookiesPath, null);
  assert.match(directoryResult.error || '', /not a regular file/i);

  const emptyFile = path.join(dir, 'empty.txt');
  fs.writeFileSync(emptyFile, '   \n');
  const emptyResult = resolveYtDlpCookies(emptyFile);
  assert.equal(emptyResult.configured, true);
  assert.equal(emptyResult.cookiesPath, null);
  assert.match(emptyResult.error || '', /empty/i);

  const binaryFile = path.join(dir, 'binary.bin');
  fs.writeFileSync(binaryFile, Buffer.from([0x00, 0x01, 0x02, 0x03]));
  const binaryResult = resolveYtDlpCookies(binaryFile);
  assert.equal(binaryResult.configured, true);
  assert.equal(binaryResult.cookiesPath, null);
  assert.match(binaryResult.error || '', /not valid text/i);
});
