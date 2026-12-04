import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hasActiveDownloadJobs,
  mergeDownloadJobs,
  transferDownloadOnce,
  type DownloadDeliveryStatus,
} from './downloadDelivery';
import type { DownloadJobDTO } from '../../shared/types';

function makeJob(id: string, status: DownloadJobDTO['status']): DownloadJobDTO {
  return {
    id,
    url: `https://example.test/${id}`,
    platform: 'Example',
    title: id,
    channelName: 'Example Channel',
    thumbnailUrl: '',
    format: 'mp4',
    quality: '720p',
    status,
    progress: status === 'completed' ? 100 : 50,
    speedText: '',
    etaText: '',
    fileSizeBytes: 100,
    fileName: `${id}.mp4`,
    downloadReady: status === 'completed',
    errorMessage: null,
    createdAt: new Date(1_700_000_000_000).toISOString(),
    completedAt: status === 'completed' ? new Date().toISOString() : null,
  };
}

test('transfer is delivered only after the response stream completes', async () => {
  const states: DownloadDeliveryStatus[] = [];
  let closeStream!: () => void;
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        closeStream = () => controller.close();
      },
    })
  );
  const savedBlobs: Blob[] = [];
  const started = new Set<string>();
  const transfer = transferDownloadOnce(
    'job-1',
    'video.mp4',
    started,
    async () => response,
    (blob) => savedBlobs.push(blob),
    (_id, state) => states.push(state)
  );

  await Promise.resolve();
  assert.deepEqual(states, ['transferring']);
  closeStream();
  assert.deepEqual(await transfer, { status: 'delivered' });
  assert.deepEqual(states, ['transferring', 'delivered']);
  assert.equal(savedBlobs[0]?.size, 3);
});

test('interrupted response streams update delivery state to failed', async () => {
  const states: DownloadDeliveryStatus[] = [];
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.error(new Error('Connection interrupted'));
      },
    })
  );
  const result = await transferDownloadOnce(
    'job-2',
    'video.mp4',
    new Set<string>(),
    async () => response,
    () => assert.fail('An incomplete response must not be saved.'),
    (_id, state) => states.push(state)
  );

  assert.equal(result.status, 'failed');
  assert.deepEqual(states, ['transferring', 'failed']);
});

test('expired file responses are distinguished from transfer failures', async () => {
  const states: DownloadDeliveryStatus[] = [];
  const result = await transferDownloadOnce(
    'job-expired',
    'video.mp4',
    new Set<string>(),
    async () => new Response('expired', { status: 410 }),
    () => assert.fail('An expired file must not be saved.'),
    (_id, state) => states.push(state)
  );

  assert.equal(result.status, 'expired');
  assert.match(result.error?.message || '', /expired/i);
  assert.deepEqual(states, ['transferring', 'expired']);
});

test('an automatic transfer starts only once for a job ID', async () => {
  let fetchCount = 0;
  let saveCount = 0;
  const started = new Set<string>();
  const fetchFile = async () => {
    fetchCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 0));
    return new Response(new Uint8Array([1]));
  };
  const onStatusChange = () => {};
  const first = transferDownloadOnce(
    'job-3',
    'video.mp4',
    started,
    fetchFile,
    () => {
      saveCount += 1;
    },
    onStatusChange
  );
  const second = await transferDownloadOnce(
    'job-3',
    'video.mp4',
    started,
    fetchFile,
    () => {
      saveCount += 1;
    },
    onStatusChange
  );

  assert.equal(second.status, 'already-started');
  assert.equal((await first).status, 'delivered');
  assert.equal(fetchCount, 1);
  assert.equal(saveCount, 1);
});

test('persisted terminal status replaces stale queue state on refresh', () => {
  const staleJob = makeJob('job-4', 'downloading');
  const persistedJob = makeJob('job-4', 'completed');
  const jobs = mergeDownloadJobs([persistedJob], [staleJob], new Set());

  assert.equal(jobs[0].status, 'completed');
  assert.equal(jobs[0].progress, 100);
});

test('polling is needed only while jobs have nonterminal statuses', () => {
  assert.equal(hasActiveDownloadJobs([makeJob('active', 'processing')]), true);
  assert.equal(
    hasActiveDownloadJobs([
      makeJob('complete', 'completed'),
      makeJob('failed', 'failed'),
      makeJob('cancelled', 'cancelled'),
    ]),
    false
  );
  assert.equal(hasActiveDownloadJobs([]), false);
});
