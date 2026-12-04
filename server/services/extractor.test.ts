import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  analyzeMediaUrl,
  buildYtDlpAnalyzeArgs,
  buildYtDlpExtractArgs,
  formatYtDlpAnalyzeError,
  getDirectorySizeBytes,
  resolveNodeJsRuntimeArg,
  runYtDlpAnalyzeProcess,
  sanitizeProcessOutput,
} from './extractor';

test('Render Free storage accounting includes nested files in the job directory', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-extractor-size-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const nestedDirectory = path.join(directory, 'fragments');
  fs.mkdirSync(nestedDirectory);
  fs.writeFileSync(path.join(directory, 'video.part'), Buffer.alloc(7));
  fs.writeFileSync(path.join(nestedDirectory, 'audio.part'), Buffer.alloc(11));

  assert.equal(getDirectorySizeBytes(directory), 18);
});

test('yt-dlp analysis keeps long URLs as one complete argument', () => {
  const url = `https://www.youtube.com/watch?v=CerqkReUHdg&tracking=${'a'.repeat(1200)}`;
  const args = buildYtDlpAnalyzeArgs(url, { jsRuntime: null, cookiesPath: null });

  assert.equal(args[args.length - 2], '--');
  assert.equal(args[args.length - 1], url);
  assert.equal(args[args.length - 1].length, url.length);
  assert.equal(args.filter((arg) => arg === url).length, 1);
  assert.equal(args.includes('--no-check-certificates'), false);
});

test('yt-dlp analysis keeps youtu.be and normalized watch URLs intact with JS runtime', () => {
  const shortUrl = 'https://youtu.be/CerqkReUHdg?si=w-_hB_X7ywugkFFC';
  const watchUrl = 'https://www.youtube.com/watch?v=CerqkReUHdg';
  const jsRuntime = resolveNodeJsRuntimeArg();

  const shortArgs = buildYtDlpAnalyzeArgs(shortUrl, { jsRuntime, cookiesPath: null });
  const watchArgs = buildYtDlpAnalyzeArgs(watchUrl, { jsRuntime, cookiesPath: null });

  assert.ok(jsRuntime?.startsWith('node:'));
  assert.equal(shortArgs[shortArgs.indexOf('--js-runtimes') + 1], jsRuntime);
  assert.equal(shortArgs[shortArgs.length - 1], shortUrl);
  assert.equal(watchArgs[watchArgs.length - 1], watchUrl);
});

test('yt-dlp extraction args preserve full URL and include shared options', () => {
  const url = 'https://youtu.be/CerqkReUHdg?si=w-_hB_X7ywugkFFC';
  const args = buildYtDlpExtractArgs(
    {
      url,
      format: 'mp4',
      quality: '480p',
      outputTemplate: '/tmp/job/out.%(ext)s',
      ffmpegBin: '/usr/bin/ffmpeg',
      maxFileSizeMb: 50,
    },
    { jsRuntime: 'node:/usr/bin/node', cookiesPath: null }
  );

  assert.equal(args[args.length - 2], '--');
  assert.equal(args[args.length - 1], url);
  assert.equal(args[args.indexOf('--js-runtimes') + 1], 'node:/usr/bin/node');
  assert.equal(args.filter((arg) => arg === url).length, 1);
});

test('spawn-based yt-dlp runner handles >10 MiB JSON stdout without maxBuffer truncation', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-analyze-spawn-'));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const mockScript = path.join(tempDir, 'mock-ytdlp.js');
  const filler = 'x'.repeat(11 * 1024 * 1024);
  fs.writeFileSync(
    mockScript,
    `
      const url = process.argv[process.argv.length - 1];
      const payload = {
        _type: 'video',
        id: 'CerqkReUHdg',
        title: 'Large Metadata Video',
        uploader: 'Chess Channel',
        duration: 615,
        formats: [{ format_id: '18', height: 360, vcodec: 'avc1', acodec: 'mp4a', filesize: 123456 }],
        captionBlob: ${JSON.stringify(filler)},
        echoedArgLength: url.length
      };
      process.stdout.write(JSON.stringify(payload));
    `
  );

  const testUrl = 'https://youtu.be/CerqkReUHdg?si=w-_hB_X7ywugkFFC';
  const metadata = await analyzeMediaUrl(testUrl, {
    ytdlpBin: process.execPath,
    assertSafeUrl: async (u) => new URL(u),
    jsRuntime: null,
    cookiesPath: null,
    runAnalyzeProcess: async (_exec, args, opts) =>
      runYtDlpAnalyzeProcess(process.execPath, [mockScript, ...args], opts),
  });

  assert.equal(metadata.url, testUrl);
  assert.equal(metadata.platform, 'YouTube');
  assert.equal(metadata.title, 'Large Metadata Video');
  assert.equal(metadata.engineMode, 'yt-dlp');
  assert.ok(metadata.availableVideoFormats.some((f) => f.quality === '360p'));
});

test('analyzeMediaUrl surfaces actual yt-dlp stderr and bot verification diagnostics', async (t) => {
  t.mock.method(console, 'info', () => undefined);
  t.mock.method(console, 'error', () => undefined);

  const testUrl = 'https://youtu.be/CerqkReUHdg?si=w-_hB_X7ywugkFFC';
  await assert.rejects(
    analyzeMediaUrl(testUrl, {
      ytdlpBin: '.render-tools/yt-dlp',
      assertSafeUrl: async (u) => new URL(u),
      jsRuntime: null,
      cookiesPath: null,
      runAnalyzeProcess: async () => ({
        stdout: '',
        stderr:
          "WARNING: [youtube] No supported JavaScript runtime could be found.\nERROR: [youtube] CerqkReUHdg: Sign in to confirm you're not a bot. Use --cookies for authentication.",
        exitCode: 1,
        signal: null,
        timedOut: false,
        outputExceeded: false,
        processError: null,
        errorCode: null,
      }),
    }),
    (err: Error) => {
      assert.match(err.message, /Unable to inspect media from YouTube\./);
      assert.match(err.message, /bot verification/i);
      assert.doesNotMatch(err.message, /https:\/\/yo/);
      assert.doesNotMatch(err.message, /Command failed:/);
      assert.equal(err.message.includes('w-_hB_X7ywugkFFC'), false);
      return true;
    }
  );
});

test('formatYtDlpAnalyzeError distinguishes timeouts, rate limits, and invalid JSON', () => {
  const timeoutMsg = formatYtDlpAnalyzeError({
    platform: 'YouTube',
    sourceUrl: 'https://www.youtube.com/watch?v=CerqkReUHdg',
    exitCode: null,
    signal: 'SIGTERM',
    timedOut: true,
    outputExceeded: false,
    timeoutMs: 45_000,
    maxStdoutBytes: 64 * 1024 * 1024,
    stderr: '',
  });
  assert.match(timeoutMsg, /timed out after 45s/i);

  const rateLimitMsg = formatYtDlpAnalyzeError({
    platform: 'YouTube',
    sourceUrl: 'https://www.youtube.com/watch?v=CerqkReUHdg',
    exitCode: 1,
    signal: null,
    timedOut: false,
    outputExceeded: false,
    timeoutMs: 45_000,
    maxStdoutBytes: 64 * 1024 * 1024,
    stderr: 'ERROR: [youtube] CerqkReUHdg: HTTP Error 429: Too Many Requests',
  });
  assert.match(rateLimitMsg, /HTTP 429/i);

  const jsonMsg = formatYtDlpAnalyzeError({
    platform: 'YouTube',
    sourceUrl: 'https://www.youtube.com/watch?v=CerqkReUHdg',
    exitCode: 0,
    signal: null,
    timedOut: false,
    outputExceeded: false,
    timeoutMs: 45_000,
    maxStdoutBytes: 64 * 1024 * 1024,
    stderr: '',
    jsonParseError: 'Unexpected end of JSON input',
  });
  assert.match(jsonMsg, /invalid metadata JSON/i);
});

test('cookie argument handling passes --cookies only for valid readable files and never uses --cookies-from-browser', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-extractor-cookies-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const validCookies = path.join(dir, 'cookies.txt');
  fs.writeFileSync(
    validCookies,
    '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1999999999\tSAPISID\tsuper-secret\n'
  );

  const url = 'https://www.youtube.com/watch?v=CerqkReUHdg';
  const analyzeWithCookies = buildYtDlpAnalyzeArgs(url, {
    jsRuntime: null,
    cookiesPath: validCookies,
  });
  const extractWithCookies = buildYtDlpExtractArgs(
    {
      url,
      format: 'mp4',
      quality: '480p',
      outputTemplate: '/tmp/job/out.%(ext)s',
      ffmpegBin: '/usr/bin/ffmpeg',
    },
    { jsRuntime: null, cookiesPath: validCookies }
  );

  assert.equal(analyzeWithCookies[analyzeWithCookies.indexOf('--cookies') + 1], path.resolve(validCookies));
  assert.equal(extractWithCookies[extractWithCookies.indexOf('--cookies') + 1], path.resolve(validCookies));
  assert.equal(analyzeWithCookies.includes('--cookies-from-browser'), false);
  assert.equal(extractWithCookies.includes('--cookies-from-browser'), false);

  const missingCookies = path.join(dir, 'nonexistent-cookies.txt');
  const analyzeMissing = buildYtDlpAnalyzeArgs(url, {
    jsRuntime: null,
    cookiesPath: missingCookies,
  });
  const extractMissing = buildYtDlpExtractArgs(
    {
      url,
      format: 'mp4',
      quality: '480p',
      outputTemplate: '/tmp/job/out.%(ext)s',
      ffmpegBin: '/usr/bin/ffmpeg',
    },
    { jsRuntime: null, cookiesPath: missingCookies }
  );

  assert.equal(analyzeMissing.includes('--cookies'), false);
  assert.equal(extractMissing.includes('--cookies'), false);
});

test('analyzeMediaUrl warns cleanly on missing cookies file, omits --cookies, and redacts paths and cookie secrets', async (t) => {
  const warnings: unknown[][] = [];
  t.mock.method(console, 'info', () => undefined);
  t.mock.method(console, 'error', () => undefined);
  t.mock.method(console, 'warn', (...args: unknown[]) => {
    warnings.push(args);
  });

  const missingCookiesPath = '/etc/secrets/missing-youtube-cookies.txt';
  let capturedArgs: string[] = [];
  const testUrl = 'https://youtu.be/CerqkReUHdg?si=w-_hB_X7ywugkFFC';

  await assert.rejects(
    analyzeMediaUrl(testUrl, {
      ytdlpBin: '.render-tools/yt-dlp',
      assertSafeUrl: async (u) => new URL(u),
      jsRuntime: null,
      cookiesPath: missingCookiesPath,
      runAnalyzeProcess: async (_exec, args) => {
        capturedArgs = args;
        return {
          stdout: '',
          stderr: `ERROR: [youtube] CerqkReUHdg: Sign in to confirm you're not a bot. Failed reading ${missingCookiesPath} Cookie: SAPISID=secret123`,
          exitCode: 1,
          signal: null,
          timedOut: false,
          outputExceeded: false,
          processError: null,
          errorCode: null,
        };
      },
    }),
    (err: Error) => {
      assert.match(err.message, /bot verification/i);
      assert.match(err.message, /Configured yt-dlp cookies file does not exist\./);
      assert.equal(err.message.includes('missing-youtube-cookies.txt'), false);
      assert.equal(err.message.includes('secret123'), false);
      return true;
    }
  );

  assert.equal(capturedArgs.includes('--cookies'), false);
  assert.equal(warnings.length, 1);
  assert.equal(JSON.stringify(warnings).includes('missing-youtube-cookies.txt'), false);
});

test('sanitizeProcessOutput redacts cookie paths, cookie tokens, and Netscape cookie rows', () => {
  const secretPath = '/etc/secrets/prod-cookies.txt';
  const rawOutput = [
    `Opening cookies file ${secretPath}`,
    'Cookie: SAPISID=abc123; __Secure-3PSID=xyz789; LOGIN_INFO=loginsecret',
    'SAPISID=standalone_secret',
    '.youtube.com\tTRUE\t/\tTRUE\t1999999999\tSID\tsuper_secret_cookie_value',
    'https://youtu.be/CerqkReUHdg?si=secret-query',
  ].join('\n');

  const scrubbed = sanitizeProcessOutput(
    rawOutput,
    'https://youtu.be/CerqkReUHdg?si=secret-query',
    [secretPath]
  );

  assert.equal(scrubbed.includes(secretPath), false);
  assert.equal(scrubbed.includes('abc123'), false);
  assert.equal(scrubbed.includes('xyz789'), false);
  assert.equal(scrubbed.includes('loginsecret'), false);
  assert.equal(scrubbed.includes('standalone_secret'), false);
  assert.equal(scrubbed.includes('super_secret_cookie_value'), false);
  assert.equal(scrubbed.includes('secret-query'), false);
  assert.match(scrubbed, /\[COOKIES PATH REDACTED\]/);
  assert.match(scrubbed, /\[NETSCAPE COOKIE ROW REDACTED\]/);
});
