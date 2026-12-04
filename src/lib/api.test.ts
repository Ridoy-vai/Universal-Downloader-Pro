import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiRequest, restoreAuthentication } from './api';

test('startup restoration attempts refresh before the session profile request', async (t) => {
  const requests: Array<{ url: string; method: string | undefined }> = [];
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({
      url: String(input),
      method: init?.method,
    });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  await restoreAuthentication();
  await apiRequest('/api/auth/me');

  assert.deepEqual(
    requests.map(({ url, method }) => [url, method]),
    [
      ['/api/auth/refresh', 'POST'],
      ['/api/auth/me', undefined],
    ]
  );
});

test('a 401 automatically refreshes and retries using HttpOnly cookies', async (t) => {
  const requests: Array<{ url: string; method: string | undefined; credentials: RequestCredentials | undefined }> = [];
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({
      url,
      method: init?.method,
      credentials: init?.credentials,
    });
    if (url === '/protected' && requests.filter((request) => request.url === url).length === 1) {
      return new Response('{"error":"Authentication required"}', {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{"ok":true}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  assert.deepEqual(await apiRequest('/protected'), { ok: true });
  assert.deepEqual(
    requests.map(({ url, method }) => [url, method]),
    [
      ['/protected', undefined],
      ['/api/auth/refresh', 'POST'],
      ['/protected', undefined],
    ]
  );
  assert.ok(requests.every((request) => request.credentials === 'include'));
});
