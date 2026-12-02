import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { test } from 'node:test';
import { createNewPasswordHash } from './passwordCredentials';

test('new password hashing rejects invalid policy inputs and accepts the six-character boundary', async () => {
  for (const password of ['abc12', 'abcdef@', 'ABCDEF1@']) {
    const result = await createNewPasswordHash(password);
    assert.equal(result.ok, false);
  }

  const valid = await createNewPasswordHash('Abc12@');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(await bcrypt.compare('Abc12@', valid.passwordHash), true);
  }
});

test('new password hashing rejects over-limit UTF-8 input without truncation', async () => {
  const result = await createNewPasswordHash(`Aa1!${'b'.repeat(69)}`);
  assert.equal(result.ok, false);
});

test('new password hashing rejects current and every historical password hash', async () => {
  const olderPassword = 'OlderPass3#';
  const previousPassword = 'Previous2@';
  const currentPassword = 'Current1!';
  const hashes = await Promise.all(
    [olderPassword, previousPassword, currentPassword].map((password) =>
      bcrypt.hash(password, 4)
    )
  );
  const [olderHash, previousHash, currentHash] = hashes;

  for (const password of [olderPassword, previousPassword, currentPassword]) {
    const result = await createNewPasswordHash(password, currentHash, [olderHash, previousHash]);
    assert.deepEqual(result, {
      ok: false,
      error: 'You cannot reuse a previously used password.',
    });
  }
});
