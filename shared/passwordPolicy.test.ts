import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPasswordPolicyErrors, isPasswordPolicyValid } from './passwordPolicy';

test('password policy accepts a six-character password with all required character classes', () => {
  assert.deepEqual(getPasswordPolicyErrors('Aa1!bc'), []);
  assert.equal(isPasswordPolicyValid('Aa1!bc'), true);
});

test('password policy reports missing length, uppercase, lowercase, number, and special character', () => {
  assert.deepEqual(getPasswordPolicyErrors('a'), [
    'Password must contain at least 6 characters.',
    'Include at least one uppercase letter (A-Z).',
    'Include at least one number (0-9).',
    'Include at least one special character.',
  ]);
  assert.equal(getPasswordPolicyErrors('abcdef!').includes('Include at least one uppercase letter (A-Z).'), true);
  assert.equal(getPasswordPolicyErrors('ABCDEF!').includes('Include at least one lowercase letter (a-z).'), true);
  assert.equal(getPasswordPolicyErrors('Abcdef!').includes('Include at least one number (0-9).'), true);
  assert.equal(getPasswordPolicyErrors('Abcdef1').includes('Include at least one special character.'), true);
});

test('password policy enforces bcrypt byte limit without truncation', () => {
  assert.equal(isPasswordPolicyValid(`Aa1!${'b'.repeat(68)}`), true);
  assert.ok(getPasswordPolicyErrors(`Aa1!${'b'.repeat(69)}`).some((error) => error.includes('72-byte limit')));
  assert.ok(getPasswordPolicyErrors('Ab1!ééé').length === 0);
});
