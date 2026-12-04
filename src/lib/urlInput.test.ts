import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createClearedUrlInputState,
  readClipboardUrl,
  shouldShowClearUrlButton,
} from './urlInput';

test('clipboard URL text is trimmed before insertion', async () => {
  assert.equal(
    await readClipboardUrl(async () => ' \n https://example.test/video \t'),
    'https://example.test/video'
  );
});

test('clipboard permission errors explain manual paste options', async () => {
  await assert.rejects(
    readClipboardUrl(async () => {
      throw new Error('Permission denied');
    }),
    /Clipboard access was denied or unavailable.*Ctrl\+V or long-press/
  );
  await assert.rejects(
    readClipboardUrl(undefined),
    /Clipboard access is unavailable.*Ctrl\+V or long-press/
  );
});

test('empty clipboard is reported and clear-button visibility follows URL input', async () => {
  await assert.rejects(readClipboardUrl(async () => ' \n '), /clipboard is empty/i);
  assert.equal(shouldShowClearUrlButton(''), false);
  assert.equal(shouldShowClearUrlButton(' '), true);
  assert.equal(shouldShowClearUrlButton('https://example.test'), true);
});

test('clearing URL entry resets its URL, metadata preview, errors, and selections', () => {
  assert.deepEqual(createClearedUrlInputState(), {
    urlInput: '',
    analyzeError: null,
    metadata: null,
    thumbFailed: false,
    selectedPlaylistUrls: [],
    format: 'mp4',
    selectedQuality: '720p',
    analyzing: false,
  });
});
