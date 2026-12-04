import type { MediaFormat, MediaMetadata } from '../../shared/types';

export interface ClearedUrlInputState {
  urlInput: string;
  analyzeError: string | null;
  metadata: MediaMetadata | null;
  thumbFailed: boolean;
  selectedPlaylistUrls: string[];
  format: MediaFormat;
  selectedQuality: string;
  analyzing: boolean;
}

export function shouldShowClearUrlButton(value: string): boolean {
  return value.length > 0;
}

export async function readClipboardUrl(
  readText: (() => Promise<string>) | undefined
): Promise<string> {
  if (!readText) {
    throw new Error('Clipboard access is unavailable. Paste manually using Ctrl+V or long-press.');
  }

  let clipboardText: string;
  try {
    clipboardText = await readText();
  } catch {
    throw new Error('Clipboard access was denied or unavailable. Paste manually using Ctrl+V or long-press.');
  }
  const value = clipboardText.trim();
  if (!value) throw new Error('The clipboard is empty. Copy a URL and try again.');
  return value;
}

export function createClearedUrlInputState(): ClearedUrlInputState {
  return {
    urlInput: '',
    analyzeError: null,
    metadata: null,
    thumbFailed: false,
    selectedPlaylistUrls: [],
    format: 'mp4',
    selectedQuality: '720p',
    analyzing: false,
  };
}
