import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSessionVersionCurrent } from './auth';

test('password reset session version invalidates older access and refresh tokens', () => {
  assert.equal(isSessionVersionCurrent(undefined, 0), true);
  assert.equal(isSessionVersionCurrent(0, 0), true);
  assert.equal(isSessionVersionCurrent(0, 1), false);
  assert.equal(isSessionVersionCurrent(1, 1), true);
});
