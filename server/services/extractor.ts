import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveYtDlpCookies, type CookiesResolution } from '../config/binaries';
import { RENDER_FREE_LIMITS, resolveEngineMode } from '../config/capabilities';
import { ENV } from '../config/env';
import { assertSafePublicUrl, resolveSafeDownloadPath } from '../utils/ssrf';
import { createOutputFilename } from '../utils/filenames';
import {
  getMediaUrlLogFields,
  redactArgv,
} from '../utils/mediaUrlDiagnostics';
import { terminateProcessTree } from '../utils/processTree';
import { detectPlatform, isPlaylistUrl } from '../../shared/downloaderLogic';
import type {
  AudioQuality,
  FormatOption,
  MediaFormat,
  MediaMetadata,
  PlaylistEntry,
  VideoQuality,
} from '../../shared/types';

const FALLBACK_THUMB = '/src/assets/images/sample_video_thumb_1796195767400.jpg';
const MAX_PROCESS_OUTPUT_CHARS = 12_000;
const ANALYZE_TIMEOUT_MS = 45_000;
const MAX_ANALYZE_STDOUT_BYTES = 64 * 1024 * 1024;
const MAX_ANALYZE_ERROR_DETAIL_CHARS = 320;

export interface YtDlpArgOptions {
  jsRuntime?: string | null;
  cookiesPath?: string | null;
}

export interface YtDlpAnalyzeProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  outputExceeded: boolean;
  processError: string | null;
  errorCode: string | null;
}

export interface AnalyzeMediaDependencies {
  ytdlpBin?: string | null;
  assertSafeUrl?: (rawUrl: string) => Promise<URL>;
  runAnalyzeProcess?: (
    executable: string,
    args: string[],
    options: { timeoutMs: number; maxStdoutBytes: number }
  ) => Promise<YtDlpAnalyzeProcessResult>;
  jsRuntime?: string | null;
  cookiesPath?: string | null;
}

/** Resolve the current Node.js binary as a yt-dlp --js-runtimes value when running under Node. */
export function resolveNodeJsRuntimeArg(execPath: string = process.execPath): string | null {
  const trimmed = execPath.trim();
  if (!trimmed) return null;
  const base = path.basename(trimmed).toLowerCase();
  if (base === 'node' || base === 'node.exe' || base.startsWith('node-')) {
    return `node:${trimmed}`;
  }
  return null;
}

function getConfiguredCookiesResolution(
  cookiesPathOverride?: string | null
): CookiesResolution {
  if (cookiesPathOverride === null) {
    return { cookiesPath: null, configured: false, error: null };
  }
  const raw = cookiesPathOverride === undefined ? ENV.YTDLP_COOKIES_PATH : cookiesPathOverride;
  return resolveYtDlpCookies(raw);
}

function getSensitiveCookiesPaths(cookiesPathOverride?: string | null): string[] {
  if (cookiesPathOverride === null) return [];
  const raw = (cookiesPathOverride === undefined ? ENV.YTDLP_COOKIES_PATH : cookiesPathOverride).trim();
  if (!raw) return [];
  const resolved = path.resolve(raw);
  return resolved === raw ? [raw] : [raw, resolved];
}

function appendSharedYtDlpArgs(
  args: string[],
  options: YtDlpArgOptions = {},
  cookiesResolution: CookiesResolution = getConfiguredCookiesResolution(options.cookiesPath)
): void {
  const jsRuntime =
    options.jsRuntime === undefined ? resolveNodeJsRuntimeArg() : options.jsRuntime;
  if (jsRuntime) {
    args.push('--js-runtimes', jsRuntime);
  }
  if (cookiesResolution.cookiesPath) {
    args.push('--cookies', cookiesResolution.cookiesPath);
  }
}

/** Build the spawn argument array for yt-dlp metadata inspection without shell interpolation. */
export function buildYtDlpAnalyzeArgs(
  url: string,
  options: YtDlpArgOptions = {},
  cookiesResolution?: CookiesResolution
): string[] {
  const args = ['--dump-single-json', '--no-warnings', '--flat-playlist'];
  appendSharedYtDlpArgs(args, options, cookiesResolution);
  args.push('--', url);
  return args;
}

/** Build the spawn argument array for yt-dlp media extraction without shell interpolation. */
export function buildYtDlpExtractArgs(
  params: {
    url: string;
    format: MediaFormat;
    quality: string;
    outputTemplate: string;
    ffmpegBin?: string | null;
    maxFileSizeMb?: number;
  },
  options: YtDlpArgOptions = {},
  cookiesResolution?: CookiesResolution
): string[] {
  const heightMap: Record<string, string> = {
    '360p': '360',
    '480p': '480',
    '720p': '720',
    '1080p': '1080',
    '1440p': '1440',
    '2160p': '2160',
  };
  const args: string[] = [
    '--newline',
    '--no-playlist',
    '--max-filesize',
    `${params.maxFileSizeMb ?? ENV.MAX_FILE_SIZE_MB}M`,
    '--print',
    'after_move:filepath',
    '--progress',
  ];
  const ffmpegBin = params.ffmpegBin === undefined ? ENV.FFMPEG_BIN : params.ffmpegBin;
  if (ffmpegBin) {
    args.push('--ffmpeg-location', ffmpegBin);
  }
  appendSharedYtDlpArgs(args, options, cookiesResolution);
  if (params.format === 'mp3') {
    const bitrate = (params.quality as AudioQuality).replace('kbps', '') || '192';
    args.push(
      '-x',
      '--audio-format',
      'mp3',
      '--audio-quality',
      `${bitrate}K`,
      '-o',
      params.outputTemplate
    );
  } else {
    const h = heightMap[params.quality];
    const formatSelector = h
      ? `bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${h}][ext=mp4]`
      : 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]';
    args.push('-f', formatSelector, '--merge-output-format', 'mp4', '-o', params.outputTemplate);
  }
  args.push('--', params.url);
  return args;
}

function appendOutputTail(current: string, chunk: Buffer): string {
  const updated = current + chunk.toString();
  return updated.length > MAX_PROCESS_OUTPUT_CHARS
    ? updated.slice(-MAX_PROCESS_OUTPUT_CHARS)
    : updated;
}

export function sanitizeProcessOutput(
  value: string,
  sourceUrl: string,
  sensitivePaths: readonly string[] = getSensitiveCookiesPaths()
): string {
  const tail =
    value.length > MAX_PROCESS_OUTPUT_CHARS * 2
      ? value.slice(-MAX_PROCESS_OUTPUT_CHARS * 2)
      : value;
  let scrubbed = tail.replaceAll(sourceUrl, '[media URL redacted]');
  for (const sensitivePath of sensitivePaths) {
    if (sensitivePath) {
      scrubbed = scrubbed.replaceAll(sensitivePath, '[COOKIES PATH REDACTED]');
    }
  }
  return scrubbed
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[URL redacted]')
    .replace(
      /\b(authorization|proxy-authorization|cookie|set-cookie)\b\s*[:=]\s*[^\r\n]*/gi,
      '$1=[REDACTED]'
    )
    .replace(
      /\b(token|password|secret|api[_-]?key|SAPISID|HSID|SSID|APISID|SID|LOGIN_INFO|VISITOR_INFO1_LIVE|SOCS|PREF|__Secure-[A-Za-z0-9_-]+)\b\s*[:=]\s*[^\s,;]+/gi,
      '$1=[REDACTED]'
    )
    .replace(
      /^[^\s\t#]+\t(?:TRUE|FALSE)\t[^\t\r\n]+\t(?:TRUE|FALSE)\t\d+\t[^\t\r\n]+\t[^\r\n]+$/gim,
      '[NETSCAPE COOKIE ROW REDACTED]'
    )
    .slice(-MAX_PROCESS_OUTPUT_CHARS);
}

function getDirectoryEntries(directory: string): string[] {
  try {
    return fs.readdirSync(directory).slice(0, 30);
  } catch {
    return [];
  }
}

export function getDirectorySizeBytes(directory: string): number {
  let totalBytes = 0;
  const visit = (currentDirectory: string) => {
    for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
      const entryPath = resolveSafeDownloadPath(currentDirectory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        visit(entryPath);
      } else if (entry.isFile()) {
        try {
          totalBytes += fs.statSync(entryPath).size;
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
            throw error;
          }
        }
      }
    }
  };
  visit(directory);
  return totalBytes;
}

function logYtDlpFailure(details: {
  jobId: string;
  sourceUrl: string;
  executable: string;
  ffmpegLocation: string | null;
  format: MediaFormat;
  quality: string;
  outputDirectory: string;
  expectedOutputPath: string;
  args: string[];
  urlArgIndex: number;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  cancelled: boolean;
  maxFileSizeMb: number;
  timeoutMs: number;
  stdout: string;
  stderr: string;
  processError?: string;
}): string {
  const safeOutput = sanitizeProcessOutput(details.stdout, details.sourceUrl);
  const safeError = sanitizeProcessOutput(details.stderr, details.sourceUrl);
  const safeProcessError = details.processError
    ? sanitizeProcessOutput(details.processError, details.sourceUrl)
    : undefined;
  const directoryEntries = getDirectoryEntries(details.outputDirectory);

  console.error('[yt-dlp] Extraction failed', {
    jobId: details.jobId,
    executable: details.executable,
    ffmpegLocation: details.ffmpegLocation,
    format: details.format,
    quality: details.quality,
    outputDirectory: details.outputDirectory,
    expectedOutputPath: details.expectedOutputPath,
    directoryEntries,
    ...getMediaUrlLogFields(details.sourceUrl),
    argv: redactArgv(details.args, details.urlArgIndex),
    urlArgIndex: details.urlArgIndex,
    urlArgCount: details.args.filter((arg) => arg === details.sourceUrl).length,
    urlArgLength: details.args[details.urlArgIndex]?.length ?? null,
    shell: false,
    exitCode: details.exitCode,
    signal: details.signal,
    timedOut: details.timedOut,
    cancelled: details.cancelled,
    maxFileSizeMb: details.maxFileSizeMb,
    timeoutMs: details.timeoutMs,
    processError: safeProcessError,
    stdout: safeOutput,
    stderr: safeError,
  });

  return [safeProcessError, safeError, safeOutput].filter(Boolean).join('\n').slice(-MAX_PROCESS_OUTPUT_CHARS);
}

function isIntermediateOutput(fileName: string, outputBaseName: string): boolean {
  const parsed = path.parse(fileName);
  return (
    /\.(?:part(?:-frag\d+)?|ytdl|temp)$/i.test(fileName) ||
    (parsed.name.toLowerCase().startsWith(`${outputBaseName}.f`.toLowerCase()) &&
      /^\.f\d+$/i.test(parsed.name.slice(outputBaseName.length)))
  );
}

function listOutputFiles(directory: string): string[] {
  try {
    return fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function getFinalOutputCandidates(
  directory: string,
  extension: string,
  outputBaseName: string
): string[] {
  return listOutputFiles(directory)
    .filter(
      (fileName) =>
        path.extname(fileName).toLowerCase() === `.${extension.toLowerCase()}` &&
        !isIntermediateOutput(fileName, outputBaseName)
    )
    .map((fileName) => resolveSafeDownloadPath(directory, fileName));
}

function getPrintedFinalPath(
  stdout: string,
  directory: string,
  extension: string,
  outputBaseName: string
): string | null {
  const safeDirectory = path.resolve(directory);
  for (const rawLine of stdout.split(/\r?\n/).reverse()) {
    const line = rawLine.trim().replace(/^["']|["']$/g, '');
    if (!line || !path.isAbsolute(line)) continue;
    const candidate = path.resolve(line);
    if (
      path.dirname(candidate) === safeDirectory &&
      path.extname(candidate).toLowerCase() === `.${extension.toLowerCase()}` &&
      !isIntermediateOutput(path.basename(candidate), outputBaseName) &&
      fs.existsSync(candidate)
    ) {
      return candidate;
    }
  }
  return null;
}

function getFfprobePath(): string {
  if (!ENV.FFPROBE_BIN) {
    throw new Error('FFprobe is required to validate the downloaded media file.');
  }
  return ENV.FFPROBE_BIN;
}

async function validateFinalMediaFile(
  filePath: string,
  format: MediaFormat,
  sourceUrl: string,
  callbacks: ExecutionCallbacks
): Promise<{ fileSizeBytes: number; streamTypes: string[]; formatNames: string }> {
  const ffprobePath = getFfprobePath();
  try {
    const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
      const child = execFile(
        ffprobePath,
        [
          '-v',
          'error',
          '-count_packets',
          '-show_entries',
          'format=format_name:stream=codec_type,nb_read_packets',
          '-of',
          'json',
          filePath,
        ],
        {
          timeout: Math.min(Math.max(ENV.JOB_TIMEOUT_MS, 30_000), 120_000),
          maxBuffer: 1024 * 1024,
          windowsHide: true,
        },
        (err, output, errorOutput) => {
          if (err) {
            reject(Object.assign(err, { stdout: String(output), stderr: String(errorOutput) }));
            return;
          }
          resolve({ stdout: String(output) });
        }
      );
      callbacks.registerChild(child);
    });
    if (callbacks.isCancelled()) throw new Error('Download cancelled by user.');
    const result = JSON.parse(stdout) as {
      format?: { format_name?: string };
      streams?: Array<{ codec_type?: string; nb_read_packets?: string | number }>;
    };
    const formatNames = result.format?.format_name || '';
    const streams = result.streams || [];
    const streamTypes = streams
      .filter((stream) => Number(stream.nb_read_packets) > 0)
      .map((stream) => stream.codec_type || '');
    const hasValidContainer =
      format === 'mp4'
        ? formatNames.split(',').includes('mp4')
        : formatNames.split(',').includes('mp3');
    const hasRequiredStreams =
      format === 'mp4'
        ? streamTypes.includes('video') && streamTypes.includes('audio')
        : streamTypes.includes('audio');

    if (!hasValidContainer || !hasRequiredStreams) {
      throw new Error(
        `Output validation failed: container=${formatNames || 'unknown'}, streams=${streamTypes.join(',') || 'none'}.`
      );
    }

    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error('Output validation failed: final media file is empty or not a regular file.');
    }
    return { fileSizeBytes: stat.size, streamTypes, formatNames };
  } catch (err) {
    if (callbacks.isCancelled()) throw new Error('Download cancelled by user.');
    const message = sanitizeProcessOutput((err as Error).message, sourceUrl);
    if (ENV.NODE_ENV !== 'production') {
      console.error('[FFmpeg] Final media validation failed', {
        ffprobePath,
        filePath,
        error: message,
      });
    }
    throw new Error(`The downloaded ${format.toUpperCase()} file could not be validated. ${message}`);
  }
}

const DEFAULT_VIDEO_FORMATS: FormatOption[] = [
  { formatId: '360p', quality: '360p', type: 'video', ext: 'mp4', filesizeBytes: 8_400_000, fps: 30, vcodec: 'h264', acodec: 'aac', label: '360p MP4 (Standard)' },
  { formatId: '480p', quality: '480p', type: 'video', ext: 'mp4', filesizeBytes: 14_200_000, fps: 30, vcodec: 'h264', acodec: 'aac', label: '480p MP4 (SD)' },
  { formatId: '720p', quality: '720p', type: 'video', ext: 'mp4', filesizeBytes: 26_500_000, fps: 30, vcodec: 'h264', acodec: 'aac', label: '720p MP4 (HD)' },
  { formatId: '1080p', quality: '1080p', type: 'video', ext: 'mp4', filesizeBytes: 52_000_000, fps: 60, vcodec: 'h264', acodec: 'aac', label: '1080p MP4 (Full HD)' },
  { formatId: '1440p', quality: '1440p', type: 'video', ext: 'mp4', filesizeBytes: 98_000_000, fps: 60, vcodec: 'vp9', acodec: 'aac', label: '1440p MP4 (2K QHD)' },
  { formatId: '2160p', quality: '2160p', type: 'video', ext: 'mp4', filesizeBytes: 194_000_000, fps: 60, vcodec: 'vp9', acodec: 'aac', label: '2160p MP4 (4K UHD)' },
  { formatId: 'best', quality: 'best', type: 'video', ext: 'mp4', filesizeBytes: null, fps: 60, vcodec: 'auto', acodec: 'aac', label: 'Best Available MP4' },
];

const DEFAULT_AUDIO_FORMATS: FormatOption[] = [
  { formatId: 'audio-128', quality: '128kbps', type: 'audio', ext: 'mp3', filesizeBytes: 3_100_000, acodec: 'mp3', label: '128 kbps MP3' },
  { formatId: 'audio-192', quality: '192kbps', type: 'audio', ext: 'mp3', filesizeBytes: 4_600_000, acodec: 'mp3', label: '192 kbps MP3' },
  { formatId: 'audio-256', quality: '256kbps', type: 'audio', ext: 'mp3', filesizeBytes: 6_200_000, acodec: 'mp3', label: '256 kbps MP3' },
  { formatId: 'audio-320', quality: '320kbps', type: 'audio', ext: 'mp3', filesizeBytes: 7_800_000, acodec: 'mp3', label: '320 kbps MP3 (Studio)' },
];

async function fetchPublicOEmbed(url: string, platform: string): Promise<{
  title?: string;
  author?: string;
  thumbnail?: string;
}> {
  let endpoint: string | null = null;
  if (platform === 'YouTube') {
    endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
  } else if (platform === 'Vimeo') {
    endpoint = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`;
  } else if (platform === 'SoundCloud') {
    endpoint = `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`;
  } else if (platform === 'Reddit') {
    endpoint = `https://www.reddit.com/oembed?url=${encodeURIComponent(url)}`;
  }
  if (!endpoint) return {};

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(endpoint, {
      signal: controller.signal,
      headers: { 'User-Agent': 'UniversalDownloaderPro/1.0' },
    });
    clearTimeout(timer);
    if (!resp.ok) return {};
    const data = (await resp.json()) as Record<string, unknown>;
    return {
      title: typeof data.title === 'string' ? data.title : undefined,
      author: typeof data.author_name === 'string' ? data.author_name : undefined,
      thumbnail: typeof data.thumbnail_url === 'string' ? data.thumbnail_url : undefined,
    };
  } catch {
    return {};
  }
}

function mapHeightToQuality(height: number): VideoQuality | null {
  if (height >= 2160) return '2160p';
  if (height >= 1440) return '1440p';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  if (height >= 360) return '360p';
  return null;
}

function clipDiagnosticText(text: string, maxChars = MAX_ANALYZE_ERROR_DETAIL_CHARS): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 3)}...`;
}

function extractPrimaryErrorText(sanitizedStderr: string): string {
  const lines = sanitizedStderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  const errorLines = lines.filter((line) => /^ERROR:/i.test(line));
  const selected = errorLines.length > 0 ? errorLines : lines.slice(-3);
  return clipDiagnosticText(selected.join(' '));
}

/** Build a sanitized, actionable error message for failed yt-dlp metadata inspection. */
export function formatYtDlpAnalyzeError(params: {
  platform: string;
  sourceUrl: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  outputExceeded: boolean;
  timeoutMs: number;
  maxStdoutBytes: number;
  stderr: string;
  processError?: string | null;
  errorCode?: string | null;
  jsonParseError?: string | null;
  cookiesError?: string | null;
  sensitivePaths?: readonly string[];
}): string {
  const sanitizedStderr = sanitizeProcessOutput(
    params.stderr,
    params.sourceUrl,
    params.sensitivePaths
  );
  const stderrDetail = extractPrimaryErrorText(sanitizedStderr);
  const safeProcessError = params.processError
    ? clipDiagnosticText(
        sanitizeProcessOutput(params.processError, params.sourceUrl, params.sensitivePaths)
      )
    : '';
  const cookieNotice = params.cookiesError ? ` ${params.cookiesError}` : '';

  let detail = '';
  if (params.timedOut) {
    detail = `Media inspection timed out after ${Math.round(params.timeoutMs / 1000)}s.${stderrDetail ? ` (${stderrDetail})` : ''}`;
  } else if (params.outputExceeded) {
    detail = `yt-dlp metadata output exceeded the ${Math.round(params.maxStdoutBytes / (1024 * 1024))} MB limit.`;
  } else if (params.errorCode || safeProcessError) {
    detail = `yt-dlp could not start (${params.errorCode || safeProcessError}).`;
  } else if (params.signal) {
    detail = `yt-dlp was terminated by signal (${params.signal}).${stderrDetail ? ` (${stderrDetail})` : ''}`;
  } else if (/sign in to confirm you.?re not a bot/i.test(sanitizedStderr)) {
    detail = `YouTube requested bot verification for this server IP (cookies or a non-datacenter IP may be required). ${stderrDetail}${cookieNotice}`;
  } else if (/http error 429|too many requests/i.test(sanitizedStderr)) {
    detail = `Upstream media host rate-limited this server (HTTP 429). ${stderrDetail}`;
  } else if (params.jsonParseError) {
    detail = `yt-dlp returned invalid metadata JSON.${stderrDetail ? ` (${stderrDetail})` : ''}`;
  } else if (stderrDetail) {
    detail = `${stderrDetail}${cookieNotice}`;
  } else if (params.exitCode !== null) {
    detail = `yt-dlp exited with code ${params.exitCode}.${cookieNotice}`;
  } else {
    detail = `yt-dlp metadata inspection failed.${cookieNotice}`;
  }

  return `Unable to inspect media from ${params.platform}. ${detail}`;
}

/** Run yt-dlp metadata inspection via spawn with streaming buffers and tree termination on timeout. */
export async function runYtDlpAnalyzeProcess(
  executable: string,
  args: string[],
  options: { timeoutMs: number; maxStdoutBytes: number }
): Promise<YtDlpAnalyzeProcessResult> {
  return new Promise<YtDlpAnalyzeProcessResult>((resolve) => {
    const child = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBuf = '';
    let timedOut = false;
    let outputExceeded = false;
    let processError: string | null = null;
    let errorCode: string | null = null;
    let settled = false;

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: stderrBuf,
        exitCode,
        signal,
        timedOut,
        outputExceeded,
        processError,
        errorCode,
      });
    };

    const stopChild = () => {
      terminateProcessTree(child).catch((err) => {
        console.error('[yt-dlp] Failed stopping analyze process:', (err as Error).message);
      });
    };

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      stopChild();
    }, options.timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (outputExceeded) return;
      if (stdoutBytes + chunk.length > options.maxStdoutBytes) {
        outputExceeded = true;
        stopChild();
        return;
      }
      stdoutChunks.push(chunk);
      stdoutBytes += chunk.length;
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf = appendOutputTail(stderrBuf, chunk);
    });

    child.on('error', (err) => {
      processError = err.message;
      errorCode = (err as NodeJS.ErrnoException).code || null;
      finish(null, null);
    });

    child.on('close', (code, signal) => {
      finish(code, signal);
    });
  });
}

export async function analyzeMediaUrl(
  rawUrl: string,
  dependencies: AnalyzeMediaDependencies = {}
): Promise<MediaMetadata> {
  const assertSafeUrl = dependencies.assertSafeUrl ?? assertSafePublicUrl;
  const safeUrl = (await assertSafeUrl(rawUrl)).toString();
  const platform = detectPlatform(safeUrl);
  const ytdlpBin = dependencies.ytdlpBin === undefined ? ENV.YTDLP_BIN : dependencies.ytdlpBin;
  console.info('[Media URL] Analyze URL normalized', {
    inputUrlLength: rawUrl.length,
    ...getMediaUrlLogFields(safeUrl),
  });

  if (ytdlpBin) {
    const cookiesResolution = getConfiguredCookiesResolution(dependencies.cookiesPath);
    const sensitivePaths = getSensitiveCookiesPaths(dependencies.cookiesPath);
    if (cookiesResolution.configured && cookiesResolution.error) {
      console.warn('[yt-dlp] Cookies file validation failed; continuing without cookies.', {
        cookiesConfigured: true,
        error: cookiesResolution.error,
      });
    }
    const args = buildYtDlpAnalyzeArgs(
      safeUrl,
      {
        jsRuntime: dependencies.jsRuntime,
        cookiesPath: dependencies.cookiesPath,
      },
      cookiesResolution
    );
    const urlArgIndex = args.length - 1;
    const urlArgCount = args.filter((arg) => arg === safeUrl).length;
    const runAnalyzeProcess = dependencies.runAnalyzeProcess ?? runYtDlpAnalyzeProcess;
    console.info('[yt-dlp] Analyze process starting', {
      executable: ytdlpBin,
      cookiesConfigured: cookiesResolution.configured,
      cookiesActive: Boolean(cookiesResolution.cookiesPath),
      ...getMediaUrlLogFields(safeUrl),
      argv: redactArgv(args, urlArgIndex),
      urlArgIndex,
      urlArgCount,
      urlArgLength: args[urlArgIndex]?.length ?? null,
      shell: false,
      timeoutMs: ANALYZE_TIMEOUT_MS,
      maxStdoutBytes: MAX_ANALYZE_STDOUT_BYTES,
    });

    const result = await runAnalyzeProcess(ytdlpBin, args, {
      timeoutMs: ANALYZE_TIMEOUT_MS,
      maxStdoutBytes: MAX_ANALYZE_STDOUT_BYTES,
    });

    const logFailure = (extra: { jsonParseError?: string | null } = {}) => {
      const stdoutTail = sanitizeProcessOutput(result.stdout, safeUrl, sensitivePaths);
      const stderrTail = sanitizeProcessOutput(result.stderr, safeUrl, sensitivePaths);
      console.error('[yt-dlp] Analyze process failed', {
        ...getMediaUrlLogFields(safeUrl),
        cookiesConfigured: cookiesResolution.configured,
        cookiesActive: Boolean(cookiesResolution.cookiesPath),
        cookiesError: cookiesResolution.error,
        argv: redactArgv(args, urlArgIndex),
        urlArgIndex,
        urlArgCount,
        urlArgLength: args[urlArgIndex]?.length ?? null,
        shell: false,
        exitCode: result.exitCode,
        errorCode: result.errorCode,
        signal: result.signal,
        timedOut: result.timedOut,
        outputExceeded: result.outputExceeded,
        processError: result.processError
          ? sanitizeProcessOutput(result.processError, safeUrl, sensitivePaths)
          : null,
        jsonParseError: extra.jsonParseError || null,
        stdoutBytes: Buffer.byteLength(result.stdout, 'utf8'),
        stdout: stdoutTail,
        stderr: stderrTail,
      });
    };

    if (
      result.timedOut ||
      result.outputExceeded ||
      result.processError ||
      result.errorCode ||
      result.signal ||
      result.exitCode !== 0
    ) {
      logFailure();
      throw new Error(
        formatYtDlpAnalyzeError({
          platform,
          sourceUrl: safeUrl,
          exitCode: result.exitCode,
          signal: result.signal,
          timedOut: result.timedOut,
          outputExceeded: result.outputExceeded,
          timeoutMs: ANALYZE_TIMEOUT_MS,
          maxStdoutBytes: MAX_ANALYZE_STDOUT_BYTES,
          stderr: result.stderr,
          processError: result.processError,
          errorCode: result.errorCode,
          cookiesError: cookiesResolution.error,
          sensitivePaths,
        })
      );
    }

    let info: any;
    try {
      info = JSON.parse(result.stdout);
    } catch (parseErr) {
      const jsonParseError = (parseErr as Error).message;
      logFailure({ jsonParseError });
      throw new Error(
        formatYtDlpAnalyzeError({
          platform,
          sourceUrl: safeUrl,
          exitCode: result.exitCode,
          signal: result.signal,
          timedOut: false,
          outputExceeded: false,
          timeoutMs: ANALYZE_TIMEOUT_MS,
          maxStdoutBytes: MAX_ANALYZE_STDOUT_BYTES,
          stderr: result.stderr,
          jsonParseError,
          cookiesError: cookiesResolution.error,
          sensitivePaths,
        })
      );
    }

    console.info('[yt-dlp] Analyze process completed', {
      ...getMediaUrlLogFields(safeUrl),
      argv: redactArgv(args, urlArgIndex),
      urlArgIndex,
      urlArgCount,
      urlArgLength: args[urlArgIndex]?.length ?? null,
      shell: false,
      exitCode: 0,
      stdoutCharacters: result.stdout.length,
      stderr: sanitizeProcessOutput(result.stderr, safeUrl, sensitivePaths),
    });

    const isPlaylist = info._type === 'playlist' && Array.isArray(info.entries);

    if (isPlaylist) {
      const entries: PlaylistEntry[] = info.entries.slice(0, 25).map((e: any, idx: number) => ({
        index: idx + 1,
        id: String(e.id || idx + 1),
        title: String(e.title || `Playlist Item ${idx + 1}`),
        url: e.url?.startsWith('http') ? e.url : safeUrl,
        durationSeconds: typeof e.duration === 'number' ? e.duration : null,
        thumbnailUrl: e.thumbnails?.[0]?.url || FALLBACK_THUMB,
      }));
      return {
        url: safeUrl,
        platform,
        title: String(info.title || `${platform} Playlist`),
        channelName: String(info.uploader || info.channel || `${platform} Creator`),
        durationSeconds: null,
        thumbnailUrl: entries[0]?.thumbnailUrl || FALLBACK_THUMB,
        isPlaylist: true,
        playlistTitle: String(info.title || `${platform} Playlist`),
        playlistCount: info.entries.length,
        playlistEntries: entries,
        availableVideoFormats: DEFAULT_VIDEO_FORMATS,
        availableAudioFormats: DEFAULT_AUDIO_FORMATS,
        engineMode: 'yt-dlp',
      };
    }

    // Extract genuinely available qualities from yt-dlp formats list
    const seenQualities = new Map<VideoQuality, FormatOption>();
    const formatsList: any[] = Array.isArray(info.formats) ? info.formats : [];
    for (const fmt of formatsList) {
      if (typeof fmt.height === 'number' && fmt.vcodec && fmt.vcodec !== 'none') {
        const q = mapHeightToQuality(fmt.height);
        if (q && !seenQualities.has(q)) {
          const size =
            typeof fmt.filesize === 'number'
              ? fmt.filesize
              : typeof fmt.filesize_approx === 'number'
                ? fmt.filesize_approx
                : null;
          seenQualities.set(q, {
            formatId: String(fmt.format_id || q),
            quality: q,
            type: 'video',
            ext: 'mp4',
            filesizeBytes: size,
            fps: typeof fmt.fps === 'number' ? fmt.fps : undefined,
            vcodec: fmt.vcodec,
            acodec: fmt.acodec !== 'none' ? fmt.acodec : 'aac',
            label: `${q} MP4`,
          });
        }
      }
    }

    const orderedQualities: VideoQuality[] = ['360p', '480p', '720p', '1080p', '1440p', '2160p'];
    const availableVideoFormats: FormatOption[] = [];
    for (const q of orderedQualities) {
      const found = seenQualities.get(q);
      if (found) availableVideoFormats.push(found);
    }
    availableVideoFormats.push({
      formatId: 'best',
      quality: 'best',
      type: 'video',
      ext: 'mp4',
      filesizeBytes: null,
      label: 'Best Available MP4',
    });

    return {
      url: safeUrl,
      platform,
      title: String(info.title || `${platform} Video`),
      channelName: String(info.uploader || info.channel || `${platform} Creator`),
      durationSeconds: typeof info.duration === 'number' ? info.duration : null,
      thumbnailUrl: typeof info.thumbnail === 'string' ? info.thumbnail : FALLBACK_THUMB,
      isPlaylist: false,
      availableVideoFormats:
        availableVideoFormats.length > 1 ? availableVideoFormats : DEFAULT_VIDEO_FORMATS,
      availableAudioFormats: DEFAULT_AUDIO_FORMATS,
      engineMode: 'yt-dlp',
    };
  }

  // Container mode without yt-dlp binary: fetch genuine public oEmbed metadata where reachable
  const oembed = await fetchPublicOEmbed(safeUrl, platform);
  const parsed = new URL(safeUrl);
  const slugHint = parsed.searchParams.get('v') || parsed.pathname.split('/').filter(Boolean).pop() || 'media';
  const playlist = isPlaylistUrl(safeUrl);

  const playlistEntries: PlaylistEntry[] | undefined = playlist
    ? [1, 2, 3].map((idx) => ({
        index: idx,
        id: `${slugHint}-${idx}`,
        title: `${oembed.title || platform + ' Collection'} — Part ${idx}`,
        url: `${safeUrl}${safeUrl.includes('?') ? '&' : '?'}item=${idx}`,
        durationSeconds: 185 + idx * 34,
        thumbnailUrl: oembed.thumbnail || FALLBACK_THUMB,
      }))
    : undefined;

  return {
    url: safeUrl,
    platform,
    title: oembed.title || `${platform} Media (${slugHint.slice(0, 24)})`,
    channelName: oembed.author || `${platform} Public Channel`,
    durationSeconds: 214,
    thumbnailUrl: oembed.thumbnail || FALLBACK_THUMB,
    isPlaylist: playlist,
    playlistTitle: playlist ? oembed.title || `${platform} Playlist` : undefined,
    playlistCount: playlist ? 3 : undefined,
    playlistEntries,
    availableVideoFormats: DEFAULT_VIDEO_FORMATS.slice(0, 5), // up to 1080p + best
    availableAudioFormats: DEFAULT_AUDIO_FORMATS,
    engineMode: resolveEngineMode({
      deploymentMode: ENV.DEPLOYMENT_MODE,
      ytdlpReady: Boolean(ENV.YTDLP_BIN),
      ffmpegReady: Boolean(ENV.FFMPEG_BIN),
    }),
  };
}

export interface ExecutionCallbacks {
  onProgress: (data: {
    status: 'downloading' | 'processing';
    progress: number;
    speedText: string;
    etaText: string;
  }) => void;
  registerChild: (child: ChildProcess) => void;
  isCancelled: () => boolean;
}

export async function executeMediaExtraction(
  params: {
    jobId: string;
    url: string;
    title: string;
    format: MediaFormat;
    quality: string;
  },
  callbacks: ExecutionCallbacks
): Promise<{ filePath: string; fileName: string; fileSizeBytes: number }> {
  if (!ENV.FFMPEG_BIN || !ENV.FFPROBE_BIN) {
    throw new Error('FFmpeg and FFprobe must be available before a download can start.');
  }
  if (!ENV.YTDLP_BIN && ENV.DEPLOYMENT_MODE !== 'local') {
    throw new Error('yt-dlp is required for media downloads on this host.');
  }

  const jobDir = resolveSafeDownloadPath(ENV.DOWNLOADS_DIR, params.jobId);
  fs.mkdirSync(jobDir, { recursive: true });

  const targetFileName = createOutputFilename(
    params.title,
    params.quality,
    params.format,
    params.jobId
  );
  const ext = params.format === 'mp3' ? 'mp3' : 'mp4';
  const outputBaseName = path.parse(targetFileName).name;
  const targetFilePath = resolveSafeDownloadPath(jobDir, targetFileName);
  const outputTemplate = resolveSafeDownloadPath(jobDir, `${outputBaseName}.%(ext)s`);

  if (ENV.DEPLOYMENT_MODE === 'render-free' && (!ENV.YTDLP_BIN || !ENV.ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE)) {
    throw new Error(
      'Media extraction is disabled in Render Free compatibility mode. Run locally on Windows or deploy the separated worker on a Linux VPS.'
    );
  }

  if (ENV.YTDLP_BIN) {
    const cookiesResolution = getConfiguredCookiesResolution();
    if (cookiesResolution.configured && cookiesResolution.error) {
      console.warn('[yt-dlp] Cookies file validation failed; continuing without cookies.', {
        jobId: params.jobId,
        cookiesConfigured: true,
        error: cookiesResolution.error,
      });
    }
    const args = buildYtDlpExtractArgs(
      {
        url: params.url,
        format: params.format,
        quality: params.quality,
        outputTemplate,
      },
      {},
      cookiesResolution
    );
    const urlArgIndex = args.length - 1;
    const urlArgCount = args.filter((arg) => arg === params.url).length;

    console.info('[yt-dlp] Starting extraction', {
      jobId: params.jobId,
      executable: ENV.YTDLP_BIN,
      ffmpegLocation: ENV.FFMPEG_BIN,
      cookiesConfigured: cookiesResolution.configured,
      cookiesActive: Boolean(cookiesResolution.cookiesPath),
      format: params.format,
      quality: params.quality,
      outputTemplate,
      mergeOutputFormat: params.format === 'mp4' ? 'mp4' : null,
      maxFileSizeMb: ENV.MAX_FILE_SIZE_MB,
      timeoutMs: ENV.JOB_TIMEOUT_MS,
      ...getMediaUrlLogFields(params.url),
      argv: redactArgv(args, urlArgIndex),
      urlArgIndex,
      urlArgCount,
      urlArgLength: args[urlArgIndex]?.length ?? null,
      shell: false,
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ENV.YTDLP_BIN!, args, {
        shell: false,
        detached: process.platform !== 'win32',
      });
      callbacks.registerChild(child);

      let timedOut = false;
      let temporaryStorageExceeded = false;
      let temporaryStorageCheckError: Error | null = null;
      const timeoutHandle = setTimeout(() => {
        timedOut = true;
        terminateProcessTree(child).catch((err) => {
          console.error(
            `[yt-dlp] Failed to stop timed-out process for job ${params.jobId}:`,
            (err as Error).message
          );
        });
      }, ENV.JOB_TIMEOUT_MS);
      const temporaryStorageMonitor =
        ENV.DEPLOYMENT_MODE === 'render-free'
          ? setInterval(() => {
              if (temporaryStorageExceeded || temporaryStorageCheckError) return;
              try {
                const maxTemporaryBytes =
                  RENDER_FREE_LIMITS.maxTemporaryStorageMb * 1024 * 1024;
                if (getDirectorySizeBytes(jobDir) > maxTemporaryBytes) {
                  temporaryStorageExceeded = true;
                  terminateProcessTree(child).catch((err) => {
                    console.error(
                      `[yt-dlp] Failed stopping over-limit job ${params.jobId}:`,
                      (err as Error).message
                    );
                  });
                }
              } catch (error) {
                temporaryStorageCheckError =
                  error instanceof Error ? error : new Error('Temporary storage size check failed.');
                terminateProcessTree(child).catch((terminateError) => {
                  console.error(
                    `[yt-dlp] Failed stopping job ${params.jobId} after a storage check error:`,
                    (terminateError as Error).message
                  );
                });
              }
            }, 250)
          : null;
      temporaryStorageMonitor?.unref();

      let failureReported = false;
      const reportFailure = (
        exitCode: number | null,
        signal: NodeJS.Signals | null,
        processError?: string
      ) => {
        if (failureReported) return '';
        failureReported = true;
        return logYtDlpFailure({
          jobId: params.jobId,
          sourceUrl: params.url,
          executable: ENV.YTDLP_BIN!,
          ffmpegLocation: ENV.FFMPEG_BIN,
          format: params.format,
          quality: params.quality,
          outputDirectory: jobDir,
          expectedOutputPath: targetFilePath,
          args,
          urlArgIndex,
          exitCode,
          signal,
          timedOut,
          cancelled: callbacks.isCancelled(),
          maxFileSizeMb: ENV.MAX_FILE_SIZE_MB,
          timeoutMs: ENV.JOB_TIMEOUT_MS,
          stdout: stdoutBuf,
          stderr: stderrBuf,
          processError,
        });
      };
      const handleProgressOutput = (output: string) => {
        for (const line of output.split(/\r?\n/)) {
          const match = line.match(
            /\[download\]\s+(\d+(?:\.\d+)?)%.*?at\s+([^\s]+).*?ETA\s+([^\s]+)/
          );
          if (match) {
            callbacks.onProgress({
              status: 'downloading',
              progress: Math.min(96, Math.round(Number(match[1]))),
              speedText: match[2],
              etaText: match[3],
            });
          } else if (line.includes('[ExtractAudio]') || line.includes('[Merger]')) {
            callbacks.onProgress({
              status: 'processing',
              progress: 97,
              speedText: 'FFmpeg',
              etaText: '00:02',
            });
          }
        }
      };

      child.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf = appendOutputTail(stdoutBuf, chunk);
        handleProgressOutput(chunk.toString());
      });

      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuf = appendOutputTail(stderrBuf, chunk);
        handleProgressOutput(chunk.toString());
      });

      child.on('error', (err) => {
        clearTimeout(timeoutHandle);
        if (temporaryStorageMonitor) clearInterval(temporaryStorageMonitor);
        const diagnostics = reportFailure(null, null, err.message);
        reject(new Error(diagnostics || err.message));
      });
      child.on('close', (code, signal) => {
        clearTimeout(timeoutHandle);
        if (temporaryStorageMonitor) clearInterval(temporaryStorageMonitor);
        if (callbacks.isCancelled()) {
          const diagnostics = reportFailure(code, signal);
          reject(new Error(`Download cancelled by user.${diagnostics ? ` ${diagnostics}` : ''}`));
          return;
        }
        if (timedOut) {
          const diagnostics = reportFailure(code, signal);
          reject(
            new Error(
              `Job terminated after exceeding host execution timeout (${Math.round(ENV.JOB_TIMEOUT_MS / 1000)}s).${diagnostics ? ` ${diagnostics}` : ''}`
            )
          );
          return;
        }
        if (temporaryStorageExceeded) {
          reject(
            new Error(
              `Temporary download data exceeded the Render Free per-job ceiling (${RENDER_FREE_LIMITS.maxTemporaryStorageMb} MB).`
            )
          );
          return;
        }
        if (temporaryStorageCheckError) {
          reject(
            new Error(
              `Could not enforce the Render Free temporary-storage limit: ${temporaryStorageCheckError.message}`
            )
          );
          return;
        }
        if (signal) {
          const diagnostics = reportFailure(code, signal);
          reject(
            new Error(
              `Extraction process was terminated by the host OS (${signal}), likely due to memory or runtime limits.${diagnostics ? ` ${diagnostics}` : ''}`
            )
          );
          return;
        }
        if (code !== 0) {
          const diagnostics = reportFailure(code, signal);
          reject(new Error(diagnostics || `yt-dlp exited with code ${code}`));
          return;
        }
        resolve();
      });
    });

    if (callbacks.isCancelled()) throw new Error('Download cancelled by user.');

    const outputFiles = listOutputFiles(jobDir);
    const candidates = getFinalOutputCandidates(jobDir, ext, outputBaseName);
    const printedPath = getPrintedFinalPath(stdoutBuf, jobDir, ext, outputBaseName);
    const printedCandidate = printedPath
      ? candidates.find((candidate) => candidate.toLowerCase() === printedPath.toLowerCase())
      : undefined;
    const expectedCandidate = candidates.find(
      (candidate) => candidate.toLowerCase() === targetFilePath.toLowerCase()
    );
    const finalFilePath =
      printedCandidate ||
      expectedCandidate ||
      (candidates.length === 1 ? candidates[0] : null);

    console.info('[yt-dlp] Process completed', {
      jobId: params.jobId,
      exitCode: 0,
      signal: null,
      ffmpegLocation: ENV.FFMPEG_BIN,
      ...getMediaUrlLogFields(params.url),
      argv: redactArgv(args, urlArgIndex),
      urlArgIndex,
      urlArgCount,
      urlArgLength: args[urlArgIndex]?.length ?? null,
      shell: false,
      outputFiles,
      finalCandidates: candidates.map((candidate) => path.basename(candidate)),
      printedFinalPath: printedPath ? path.basename(printedPath) : null,
      stdout: sanitizeProcessOutput(stdoutBuf, params.url),
      stderr: sanitizeProcessOutput(stderrBuf, params.url),
    });

    if (!finalFilePath) {
      const diagnostics = logYtDlpFailure({
        jobId: params.jobId,
        sourceUrl: params.url,
        executable: ENV.YTDLP_BIN,
        ffmpegLocation: ENV.FFMPEG_BIN,
        format: params.format,
        quality: params.quality,
        outputDirectory: jobDir,
        expectedOutputPath: targetFilePath,
        args,
        urlArgIndex,
        exitCode: 0,
        signal: null,
        timedOut: false,
        cancelled: callbacks.isCancelled(),
        maxFileSizeMb: ENV.MAX_FILE_SIZE_MB,
        timeoutMs: ENV.JOB_TIMEOUT_MS,
        stdout: stdoutBuf,
        stderr: stderrBuf,
      });
      throw new Error(
        `yt-dlp exited successfully but did not produce one unambiguous final .${ext} file. Intermediate files: ${outputFiles.join(', ') || 'none'}.${diagnostics ? ` ${diagnostics}` : ''}`
      );
    }

    if (ENV.NODE_ENV !== 'production') {
      console.info('[yt-dlp] Final output selected', {
        jobId: params.jobId,
        filePath: finalFilePath,
        fileName: path.basename(finalFilePath),
      });
    }

    const validation = await validateFinalMediaFile(
      finalFilePath,
      params.format,
      params.url,
      callbacks
    );
    if (validation.fileSizeBytes > ENV.MAX_FILE_SIZE_MB * 1024 * 1024) {
      throw new Error(`Extracted file exceeds host ceiling (${ENV.MAX_FILE_SIZE_MB} MB).`);
    }
    if (ENV.NODE_ENV !== 'production') {
      console.info('[FFmpeg] Final media validated', {
        jobId: params.jobId,
        filePath: finalFilePath,
        fileSizeBytes: validation.fileSizeBytes,
        container: validation.formatNames,
        streamTypes: validation.streamTypes,
      });
    }
    return {
      filePath: finalFilePath,
      fileName: path.basename(finalFilePath),
      fileSizeBytes: validation.fileSizeBytes,
    };
  }

  // Only allow FFmpeg local preview synthesis in local development mode; never fake extraction on VPS/Render
  if (ENV.DEPLOYMENT_MODE !== 'local' || !ENV.FFMPEG_BIN) {
    throw new Error(
      ENV.DEPLOYMENT_MODE === 'vps'
        ? 'yt-dlp binary is not installed on this Linux VPS worker.'
        : 'Neither yt-dlp nor ffmpeg is available on this server.'
    );
  }

  const steps = [18, 36, 55, 74, 88];
  for (let i = 0; i < steps.length; i++) {
    if (callbacks.isCancelled()) {
      throw new Error('Download cancelled by user.');
    }
    callbacks.onProgress({
      status: 'downloading',
      progress: steps[i],
      speedText: `${(2.4 + i * 0.4).toFixed(1)} MB/s`,
      etaText: `00:0${Math.max(1, 5 - i)}`,
    });
    await new Promise((r) => setTimeout(r, 260));
  }

  callbacks.onProgress({
    status: 'processing',
    progress: 94,
    speedText: 'FFmpeg Mux',
    etaText: '00:01',
  });

  const ffArgs =
    params.format === 'mp3'
      ? [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=4',
          '-b:a',
          params.quality === '320kbps' ? '320k' : '192k',
          targetFilePath,
        ]
      : [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=c=#0f172a:s=1280x720:d=3',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=3',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-shortest',
          targetFilePath,
        ];

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ENV.FFMPEG_BIN!, ffArgs, {
      shell: false,
      detached: process.platform !== 'win32',
    });
    callbacks.registerChild(child);
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      terminateProcessTree(child).catch((err) => {
        console.error(
          `[FFmpeg] Failed to stop timed-out process for job ${params.jobId}:`,
          (err as Error).message
        );
      });
    }, ENV.JOB_TIMEOUT_MS);

    let errText = '';
    child.stderr.on('data', (d: Buffer) => {
      errText += d.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timeoutHandle);
      reject(err);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timeoutHandle);
      if (callbacks.isCancelled()) {
        reject(new Error('Download cancelled by user.'));
        return;
      }
      if (timedOut) {
        reject(new Error('FFmpeg job exceeded execution timeout.'));
        return;
      }
      if (signal) {
        reject(new Error(`FFmpeg terminated by host signal (${signal}).`));
        return;
      }
      if (code !== 0) {
        reject(new Error(errText.slice(-200) || `FFmpeg exited with code ${code}`));
        return;
      }
      resolve();
    });
  });

  const stat = fs.statSync(targetFilePath);
  if (stat.size <= 0) {
    throw new Error('Output file is empty after FFmpeg packaging.');
  }
  return { filePath: targetFilePath, fileName: targetFileName, fileSizeBytes: stat.size };
}
