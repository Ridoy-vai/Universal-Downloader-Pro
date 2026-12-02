import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { test } from 'node:test';
import {
  cancellationLimiter,
  metadataExtractionLimiter,
  pollingLimiter,
} from './rateLimits';

test('polling and cancellation use independent limits from metadata extraction', async () => {
  const app = express();
  app.post('/analyze', metadataExtractionLimiter, (_req, res) => res.sendStatus(204));
  app.get('/jobs', pollingLimiter, (_req, res) => res.sendStatus(204));
  app.post('/cancel', cancellationLimiter, (_req, res) => res.sendStatus(204));
  const server = app.listen(0);
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    let response: Response | null = null;
    for (let request = 0; request < 31; request += 1) {
      response = await fetch(`${baseUrl}/analyze`, { method: 'POST' });
    }
    assert.equal(response?.status, 429);
    assert.ok(Number(response?.headers.get('retry-after')) > 0);
    const limited = (await response!.json()) as {
      code?: string;
      retryAfterSeconds?: number;
      error?: string;
    };
    assert.equal(limited.code, 'RATE_LIMITED');
    assert.ok((limited.retryAfterSeconds ?? 0) > 0);
    assert.match(limited.error || '', /retry in/i);

    for (let request = 0; request < 40; request += 1) {
      const pollResponse = await fetch(`${baseUrl}/jobs`);
      assert.equal(pollResponse.status, 204);
    }
    const cancelResponse = await fetch(`${baseUrl}/cancel`, { method: 'POST' });
    assert.equal(cancelResponse.status, 204);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
