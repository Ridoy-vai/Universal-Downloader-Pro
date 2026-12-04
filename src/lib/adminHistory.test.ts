import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getAdminHistoryRange,
  getAdminHistoryViewState,
  normalizeAdminHistoryPage,
} from './adminHistory';
import type { DownloadHistoryDTO } from '../../shared/types';

function makeRecords(count: number, start = 1): DownloadHistoryDTO[] {
  return Array.from({ length: count }, (_value, index) => ({
    id: `${start + index}`,
    url: `https://example.test/video/${start + index}`,
    platform: 'Example',
    title: `Download ${start + index}`,
    channelName: 'Example Channel',
    thumbnailUrl: '',
    format: 'mp4',
    quality: '720p',
    fileSizeBytes: 100,
    status: 'completed',
    createdAt: new Date(1_700_000_000_000 + (start + index) * 1000).toISOString(),
  }));
}

test('admin history calculates page-one and page-two ranges for 17 records at 10 per page', () => {
  const firstPage = normalizeAdminHistoryPage({
    records: makeRecords(10),
    total: 17,
    page: 1,
    limit: 10,
    totalPages: 2,
  }, 1, 10);
  assert.deepEqual(getAdminHistoryRange(firstPage.page, firstPage.limit, firstPage.total), {
    start: 1,
    end: 10,
    totalPages: 2,
  });
  assert.equal(firstPage.warning, null);

  const secondPage = normalizeAdminHistoryPage({
    records: makeRecords(7, 11),
    total: 17,
    page: 2,
    limit: 10,
    totalPages: 2,
  }, 2, 10);
  assert.deepEqual(getAdminHistoryRange(secondPage.page, secondPage.limit, secondPage.total), {
    start: 11,
    end: 17,
    totalPages: 2,
  });
});

test('admin history calculates 17-record ranges with a page size of 25', () => {
  const page = normalizeAdminHistoryPage({
    records: makeRecords(17),
    total: 17,
    page: 1,
    limit: 25,
    totalPages: 1,
  }, 1, 25);
  assert.deepEqual(getAdminHistoryRange(page.page, page.limit, page.total), {
    start: 1,
    end: 17,
    totalPages: 1,
  });
});

test('zero records produce a finite empty range and an empty view state', () => {
  const page = normalizeAdminHistoryPage({
    records: [],
    total: 0,
    page: 1,
    limit: 10,
    totalPages: 1,
  }, 1, 10);
  assert.deepEqual(getAdminHistoryRange(page.page, page.limit, page.total), {
    start: 0,
    end: 0,
    totalPages: 1,
  });
  assert.equal(
    getAdminHistoryViewState({
      loading: false,
      error: null,
      total: page.total,
      records: page.records,
    }),
    'empty'
  );
});

test('records with a zero or missing total are shown and flagged as contract inconsistencies', () => {
  for (const payload of [
    { records: makeRecords(10), total: 0, page: 1, limit: 10, totalPages: 0 },
    { records: makeRecords(7, 11), page: 2, limit: 10 },
  ]) {
    const page = normalizeAdminHistoryPage(payload, 2, 10);
    assert.ok(page.records.length > 0);
    assert.ok(page.total > 0);
    assert.ok(page.warning);
    assert.equal(
      getAdminHistoryViewState({
        loading: false,
        error: null,
        total: page.total,
        records: page.records,
      }),
      'records'
    );
  }
});

test('legacy items and missing pagination metadata are normalized with a warning', () => {
  const page = normalizeAdminHistoryPage({
    items: makeRecords(10),
    total: 17,
    page: 1,
  }, 1, 10);
  assert.equal(page.records.length, 10);
  assert.equal(page.limit, 10);
  assert.equal(page.totalPages, 2);
  assert.match(page.warning || '', /legacy "items"/);
  assert.deepEqual(getAdminHistoryRange(page.page, page.limit, page.total), {
    start: 1,
    end: 10,
    totalPages: 2,
  });
});

test('history API contract failures and failed requests render an error state, not empty', () => {
  assert.throws(
    () => normalizeAdminHistoryPage({ total: 17, page: 1, limit: 10 }, 1, 10),
    /expected a "records" array/
  );
  assert.equal(
    getAdminHistoryViewState({
      loading: false,
      error: 'Network request failed.',
      total: 0,
      records: [],
    }),
    'error'
  );
  assert.equal(
    getAdminHistoryViewState({
      loading: true,
      error: null,
      total: 0,
      records: [],
    }),
    'loading'
  );
});
