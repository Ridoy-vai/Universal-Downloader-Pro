import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createOutputFilename,
  MAX_GENERATED_FILENAME_LENGTH,
} from './filenames';
import { sanitizeFilename } from './ssrf';

const jobId = 'abcdef1234567890';

test('caps 240- and 500-character output names for MP4 and MP3', () => {
  const cases = [
    { title: 'a'.repeat(240), format: 'mp4' as const, suffix: '.mp4' },
    { title: 'b'.repeat(500), format: 'mp3' as const, suffix: '.mp3' },
    { title: 'c'.repeat(500), format: 'mp4' as const, suffix: '.mp4' },
    { title: 'd'.repeat(240), format: 'mp3' as const, suffix: '.mp3' },
  ];

  for (const item of cases) {
    const filename = createOutputFilename(item.title, '720p', item.format, jobId);
    assert.ok(filename.length <= MAX_GENERATED_FILENAME_LENGTH);
    assert.ok(filename.endsWith(item.suffix));
    assert.ok(filename.startsWith(item.title[0]));
    assert.ok(filename.includes('_1234567890.'));
  }
});

test('preserves Bangla and truncates emoji only at grapheme boundaries', () => {
  const bangla = 'বাংলা'.repeat(100);
  const banglaFilename = createOutputFilename(bangla, '720p', 'mp4', jobId);
  assert.ok(banglaFilename.startsWith('বাংলা'));
  assert.ok(banglaFilename.length <= MAX_GENERATED_FILENAME_LENGTH);

  const familyEmoji = '👨‍👩‍👧‍👦';
  const emojiFilename = createOutputFilename(
    familyEmoji.repeat(80),
    '192kbps',
    'mp3',
    jobId
  );
  const filenameSuffix = '_192kbps_1234567890.mp3';
  const shortenedTitle = emojiFilename.slice(0, -filenameSuffix.length);
  const segments = [
    ...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(shortenedTitle),
  ].map(({ segment }) => segment);

  assert.ok(emojiFilename.length <= MAX_GENERATED_FILENAME_LENGTH);
  assert.ok(segments.length > 0);
  assert.ok(segments.every((segment) => segment === familyEmoji));
});

test('adds distinct job suffixes to duplicate long titles', () => {
  const title = 'Duplicate title '.repeat(40);
  const first = createOutputFilename(title, '720p', 'mp4', 'job-1234567890');
  const second = createOutputFilename(title, '720p', 'mp4', 'job-abcdefghij');

  assert.notEqual(first, second);
  assert.ok(first.length <= MAX_GENERATED_FILENAME_LENGTH);
  assert.ok(second.length <= MAX_GENERATED_FILENAME_LENGTH);
  assert.ok(first.endsWith('_1234567890.mp4'));
  assert.ok(second.endsWith('_abcdefghij.mp4'));
});

test('keeps short names unchanged apart from existing normalization and sanitization', () => {
  assert.equal(createOutputFilename('A Cool Title', '720p', 'mp4', jobId), 'A_Cool_Title_720p.mp4');
  assert.equal(createOutputFilename('Audio clip', '192kbps', 'mp3', jobId), 'Audio_clip_192kbps.mp3');
  assert.equal(sanitizeFilename('CON'), '_CON');
  assert.equal(sanitizeFilename('COM1.txt'), '_COM1.txt');
  assert.equal(sanitizeFilename('a/b\\c:*?"<>|'), 'abc');
  assert.equal(sanitizeFilename('বাংলা🙂'), 'বাংলা🙂');
});
