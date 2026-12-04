import assert from 'node:assert/strict';
import test from 'node:test';
import { getMediaUrlLogFields, redactArgv, redactMediaUrl } from './mediaUrlDiagnostics';

test('redacts YouTube watch query values while retaining URL length', () => {
  const url = 'https://www.youtube.com/watch?v=CerqkReUHdg';
  const fields = getMediaUrlLogFields(url);

  assert.equal(fields.urlLength, url.length);
  assert.match(fields.redactedUrl, /^https:\/\/www\.youtube\.com\/watch\?/);
  assert.equal(fields.redactedUrl.includes('CerqkReUHdg'), false);
});

test('redacts youtu.be path IDs and sensitive query values', () => {
  const url = 'https://youtu.be/CerqkReUHdg?t=30&token=not-for-logs';
  const redacted = redactMediaUrl(url);

  assert.match(redacted, /^https:\/\/youtu\.be\/\[REDACTED:11\]\?/);
  assert.equal(redacted.includes('CerqkReUHdg'), false);
  assert.equal(redacted.includes('not-for-logs'), false);
});

test('redactArgv redacts target URL and cookie arguments in all forms', () => {
  const args = [
    '--dump-single-json',
    '--cookies',
    '/etc/secrets/youtube-cookies.txt',
    '--cookies=/etc/secrets/inline-cookies.txt',
    '--cookies-from-browser',
    'chrome',
    '--',
    'https://youtu.be/CerqkReUHdg?si=secret-token',
  ];
  const redacted = redactArgv(args, args.length - 1);

  assert.equal(redacted[2], '[COOKIES PATH REDACTED]');
  assert.equal(redacted[3], '--cookies=[COOKIES PATH REDACTED]');
  assert.equal(redacted[5], '[COOKIES PATH REDACTED]');
  assert.equal(redacted[7].includes('CerqkReUHdg'), false);
  assert.equal(redacted[7].includes('secret-token'), false);
});
