import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type MediaBinaryName = 'yt-dlp' | 'ffmpeg' | 'ffprobe';

export interface BinaryResolution {
  executablePath: string | null;
  version: string | null;
  configured: boolean;
  error: string | null;
}

export interface CookiesResolution {
  cookiesPath: string | null;
  configured: boolean;
  error: string | null;
}

export type BinaryProbe = (executablePath: string, args: string[]) => string;

export function getExecutableName(name: MediaBinaryName, platform: string): string {
  return platform === 'win32' ? `${name}.exe` : name;
}

function getVersionArgs(name: MediaBinaryName): string[] {
  return name === 'yt-dlp' ? ['--version'] : ['-version'];
}

function probeExecutable(executablePath: string, args: string[]): string {
  const result = spawnSync(executablePath, args, {
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error('Version command returned a non-zero exit code.');
  }
  return `${result.stdout || ''}\n${result.stderr || ''}`.trim();
}

export function resolveBinary(
  configuredPath: string | undefined,
  name: MediaBinaryName,
  platform: string,
  probe: BinaryProbe = probeExecutable
): BinaryResolution {
  const resolvedConfiguredPath = configuredPath?.trim() || '';
  const configured = Boolean(resolvedConfiguredPath);
  const executablePath =
    resolvedConfiguredPath || getExecutableName(name, platform);
  try {
    const output = probe(executablePath, getVersionArgs(name));
    const version = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (!version) throw new Error('Version command returned no version text.');
    return { executablePath, version, configured, error: null };
  } catch {
    return {
      executablePath: null,
      version: null,
      configured,
      error: configured ? 'Configured executable is unavailable.' : 'Executable was not found on PATH.',
    };
  }
}

export function resolveFfprobeBinary(
  configuredPath: string | undefined,
  ffmpegPath: string | null,
  platform: string,
  probe: BinaryProbe = probeExecutable
): BinaryResolution {
  if (configuredPath?.trim()) {
    return resolveBinary(configuredPath, 'ffprobe', platform, probe);
  }

  if (ffmpegPath) {
    const pathApi = platform === 'win32' ? path.win32 : path.posix;
    const ffmpegDirectory = pathApi.dirname(ffmpegPath);
    if (ffmpegDirectory !== '.') {
      const adjacentProbe = pathApi.join(
        ffmpegDirectory,
        getExecutableName('ffprobe', platform)
      );
      const adjacentResolution = resolveBinary(adjacentProbe, 'ffprobe', platform, probe);
      if (adjacentResolution.executablePath) {
        return { ...adjacentResolution, configured: false };
      }
    }
  }

  return resolveBinary(undefined, 'ffprobe', platform, probe);
}

/** Validate an optional yt-dlp cookies file path without exposing paths or file contents. */
export function resolveYtDlpCookies(configuredPath: string | undefined): CookiesResolution {
  const trimmed = configuredPath?.trim() || '';
  if (!trimmed) {
    return { cookiesPath: null, configured: false, error: null };
  }

  const resolvedPath = path.resolve(trimmed);
  try {
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile()) {
      return {
        cookiesPath: null,
        configured: true,
        error: 'Configured yt-dlp cookies path is not a regular file.',
      };
    }
    fs.accessSync(resolvedPath, fs.constants.R_OK);
    if (stat.size <= 0) {
      return {
        cookiesPath: null,
        configured: true,
        error: 'Configured yt-dlp cookies file is empty.',
      };
    }

    const fd = fs.openSync(resolvedPath, 'r');
    try {
      const sample = Buffer.alloc(Math.min(stat.size, 4096));
      const bytesRead = fs.readSync(fd, sample, 0, sample.length, 0);
      const preview = sample.subarray(0, bytesRead).toString('utf8');
      if (!preview.trim()) {
        return {
          cookiesPath: null,
          configured: true,
          error: 'Configured yt-dlp cookies file is empty.',
        };
      }
      if (preview.includes('\u0000')) {
        return {
          cookiesPath: null,
          configured: true,
          error: 'Configured yt-dlp cookies file is not valid text.',
        };
      }
    } finally {
      fs.closeSync(fd);
    }

    return { cookiesPath: resolvedPath, configured: true, error: null };
  } catch (err) {
    const code =
      err instanceof Error && 'code' in err ? String((err as NodeJS.ErrnoException).code) : '';
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        cookiesPath: null,
        configured: true,
        error: 'Configured yt-dlp cookies file does not exist.',
      };
    }
    if (code === 'EACCES' || code === 'EPERM') {
      return {
        cookiesPath: null,
        configured: true,
        error: 'Configured yt-dlp cookies file is not readable.',
      };
    }
    return {
      cookiesPath: null,
      configured: true,
      error: 'Configured yt-dlp cookies file could not be accessed.',
    };
  }
}
