import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import downloadsRoutes from '../routes/downloads';
import { createCorsMiddleware } from './cors';

test('production analyze preflight succeeds and reaches the POST route only for the actual request', async () => {
  const app = express();
  const origin = 'https://universal-downloader-pro.vercel.app';
  let downstreamRequests = 0;

  app.use(
    createCorsMiddleware({
      appUrl: 'https://universal-downloader-pro-api.onrender.com',
    })
  );
  app.use((_req, _res, next) => {
    downstreamRequests += 1;
    next();
  });
  app.use(express.json());
  app.use('/api/downloader', downloadsRoutes);

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/downloader/analyze`;

    const preflight = await fetch(endpoint, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type, x-requested-with',
      },
    });

    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
    assert.match(preflight.headers.get('access-control-allow-methods') || '', /\bPOST\b/i);
    assert.match(
      preflight.headers.get('access-control-allow-headers') || '',
      /content-type/i
    );
    assert.match(
      preflight.headers.get('access-control-allow-headers') || '',
      /x-requested-with/i
    );
    assert.equal(downstreamRequests, 0);

    const postResponse = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'X-Requested-With': 'UniversalDownloaderPro',
      },
      body: '{}',
    });

    assert.equal(postResponse.status, 400);
    assert.equal(postResponse.headers.get('access-control-allow-origin'), origin);
    assert.match((await postResponse.json()).error, /public video or audio URL/i);
    assert.equal(downstreamRequests, 1);

    const deniedOriginPreflight = await fetch(endpoint, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://untrusted.example',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type, x-requested-with',
      },
    });

    assert.ok(deniedOriginPreflight.status >= 200 && deniedOriginPreflight.status < 300);
    assert.equal(deniedOriginPreflight.headers.get('access-control-allow-origin'), null);
    assert.equal(downstreamRequests, 1);
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  }
});
