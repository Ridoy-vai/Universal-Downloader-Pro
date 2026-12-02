import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  isPrivateOrReservedIp,
  resolveSafeDownloadPath,
  sanitizeFilename,
  validatePublicHttpUrlSyntax,
} from './ssrf';

test('isPrivateOrReservedIp blocks loopback, RFC1918, link-local, and IPv6 private ranges', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.5.12'), true);
  assert.equal(isPrivateOrReservedIp('172.16.0.1'), true);
  assert.equal(isPrivateOrReservedIp('172.31.255.255'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);

  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('172.32.0.1'), false);
  assert.equal(isPrivateOrReservedIp('142.250.190.46'), false);
});

test('validatePublicHttpUrlSyntax rejects unsafe schemes, credentials, and local hosts', () => {
  assert.throws(() => validatePublicHttpUrlSyntax('file:///etc/passwd'));
  assert.throws(() => validatePublicHttpUrlSyntax('javascript:alert(1)'));
  assert.throws(() => validatePublicHttpUrlSyntax('http://localhost:3000/secret'));
  assert.throws(() => validatePublicHttpUrlSyntax('http://127.0.0.1/admin'));
  assert.throws(() => validatePublicHttpUrlSyntax('http://169.254.169.254/latest/meta-data/'));
  assert.throws(() => validatePublicHttpUrlSyntax('https://user:pass@youtube.com/watch?v=1'));
  assert.throws(() => validatePublicHttpUrlSyntax('https://internal.local/stream'));

  const valid = validatePublicHttpUrlSyntax('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(valid.hostname, 'www.youtube.com');
});

test('resolveSafeDownloadPath prevents path traversal attacks', () => {
  const base = path.resolve('/tmp/downloads');
  const ok = resolveSafeDownloadPath(base, 'job-123', 'video.mp4');
  assert.equal(ok.startsWith(base + path.sep), true);

  assert.throws(() => resolveSafeDownloadPath(base, '..', '..', 'etc', 'passwd'));
  assert.throws(() => resolveSafeDownloadPath(base, 'job-123/../../secret.txt'));
});

test('sanitizeFilename strips dangerous characters and dots', () => {
  assert.equal(sanitizeFilename('../../evil<script>.mp4'), 'evilscript.mp4');
  assert.equal(sanitizeFilename('My Cool Video (1080p)!'), 'My_Cool_Video_1080p');
});
