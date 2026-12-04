import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDeploymentMode } from './env';

test('deployment mode preserves Render Free aliases and supports explicit paid Render mode', () => {
  assert.equal(resolveDeploymentMode('render'), 'render-free');
  assert.equal(resolveDeploymentMode('render-free'), 'render-free');
  assert.equal(resolveDeploymentMode('render-paid'), 'render');
  assert.equal(resolveDeploymentMode('render-production'), 'render');
  assert.equal(resolveDeploymentMode('', 'true'), 'render-free');
});
