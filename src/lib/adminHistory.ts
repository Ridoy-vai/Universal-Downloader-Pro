import type { DownloadHistoryDTO } from '../../shared/types';

export interface AdminHistoryPage {
  records: DownloadHistoryDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  warning: string | null;
}

export type AdminHistoryViewState = 'loading' | 'error' | 'empty' | 'page-empty' | 'records';

const ALLOWED_LIMITS = [10, 25, 50, 100];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseInteger(value: unknown, minimum: number): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : null;
}

function isHistoryRecord(value: unknown): value is DownloadHistoryDTO {
  if (!isObject(value)) return false;
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.url === 'string' &&
    typeof value.platform === 'string' &&
    typeof value.title === 'string' &&
    typeof value.channelName === 'string' &&
    typeof value.thumbnailUrl === 'string' &&
    (value.format === 'mp4' || value.format === 'mp3') &&
    typeof value.quality === 'string' &&
    (value.fileSizeBytes === null ||
      (typeof value.fileSizeBytes === 'number' &&
        Number.isFinite(value.fileSizeBytes) &&
        value.fileSizeBytes >= 0)) &&
    ['completed', 'failed', 'cancelled'].includes(String(value.status)) &&
    typeof value.createdAt === 'string'
  );
}

export function normalizeAdminHistoryPage(
  payload: unknown,
  requestedPage: number,
  requestedLimit: number
): AdminHistoryPage {
  if (!isObject(payload)) {
    throw new Error('History API contract error: expected a JSON object.');
  }

  const warnings: string[] = [];
  const requestedPageSafe = parseInteger(requestedPage, 1) ?? 1;
  const requestedLimitSafe = ALLOWED_LIMITS.includes(requestedLimit) ? requestedLimit : 10;

  let rawRecords: unknown[];
  if (Array.isArray(payload.records)) {
    rawRecords = payload.records;
  } else if (Array.isArray(payload.items)) {
    rawRecords = payload.items;
    warnings.push('History API returned legacy "items"; expected "records".');
  } else {
    throw new Error('History API contract error: expected a "records" array.');
  }

  if (!rawRecords.every(isHistoryRecord)) {
    throw new Error('History API contract error: one or more history records are invalid.');
  }

  const records = rawRecords.map((record) => ({
    id: record.id,
    url: record.url,
    platform: record.platform,
    title: record.title,
    channelName: record.channelName,
    thumbnailUrl: record.thumbnailUrl,
    format: record.format,
    quality: record.quality,
    fileSizeBytes: record.fileSizeBytes,
    status: record.status,
    createdAt: record.createdAt,
  }));

  const pageValue = parseInteger(payload.page, 1);
  const limitValue = parseInteger(payload.limit, 1);
  const reportedTotal = parseInteger(payload.total, 0);
  if (pageValue === null) warnings.push('History API omitted or invalidated "page"; using the requested page.');
  if (limitValue === null || !ALLOWED_LIMITS.includes(limitValue)) {
    warnings.push('History API omitted or returned an unsupported "limit"; using the requested limit.');
  }
  const page = pageValue ?? requestedPageSafe;
  const limit = limitValue && ALLOWED_LIMITS.includes(limitValue)
    ? limitValue
    : requestedLimitSafe;

  if (reportedTotal === null) {
    warnings.push('History API omitted or invalidated "total"; deriving a safe count from this page.');
  } else if (records.length > 0 && reportedTotal === 0) {
    warnings.push('History API returned records with total 0; deriving a safe count from this page.');
  }

  const minimumVisibleTotal = (page - 1) * limit + records.length;
  if (reportedTotal !== null && reportedTotal < minimumVisibleTotal) {
    warnings.push('History API total is smaller than the returned page; deriving a safe count.');
  }
  const total = reportedTotal === null || (records.length > 0 && reportedTotal === 0)
    ? Math.max(records.length, minimumVisibleTotal)
    : Math.max(reportedTotal, minimumVisibleTotal);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const reportedTotalPages = parseInteger(payload.totalPages, 1);
  if (reportedTotalPages !== totalPages) {
    warnings.push('History API totalPages did not match total and limit; recalculated pagination.');
  }
  const safePage = Math.min(page, totalPages);

  if (total > 0 && records.length === 0) {
    warnings.push(`History API reports ${total} records but returned none for page ${safePage}.`);
  }

  return {
    records,
    total,
    page: safePage,
    limit,
    totalPages,
    warning: warnings.length > 0 ? warnings.join(' ') : null,
  };
}

export function getAdminHistoryRange(page: number, limit: number, total: number): {
  start: number;
  end: number;
  totalPages: number;
} {
  const safeLimit = ALLOWED_LIMITS.includes(limit) ? limit : 10;
  const safeTotal = parseInteger(total, 0) ?? 0;
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeLimit));
  const safePage = Math.min(parseInteger(page, 1) ?? 1, totalPages);

  if (safeTotal === 0) return { start: 0, end: 0, totalPages };
  return {
    start: (safePage - 1) * safeLimit + 1,
    end: Math.min(safePage * safeLimit, safeTotal),
    totalPages,
  };
}

export function getAdminHistoryViewState(input: {
  loading: boolean;
  error: string | null;
  total: number;
  records: DownloadHistoryDTO[];
}): AdminHistoryViewState {
  if (input.loading && input.records.length === 0 && !input.error) return 'loading';
  if (input.error && input.records.length === 0) return 'error';
  if (input.records.length > 0) return 'records';
  return input.total > 0 ? 'page-empty' : 'empty';
}
