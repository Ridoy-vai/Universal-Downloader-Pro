import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { PasswordInput } from './PasswordInput';

test('password fields render hidden by default with an accessible show control', () => {
  const markup = renderToStaticMarkup(
    createElement(PasswordInput, { id: 'password', value: '', readOnly: true })
  );

  assert.match(markup, /type="password"/);
  assert.match(markup, /aria-label="Show password"/);
  assert.match(markup, /aria-pressed="false"/);
  assert.match(markup, /type="button"/);
});
