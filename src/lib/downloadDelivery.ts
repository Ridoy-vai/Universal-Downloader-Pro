import type { DownloadJobDTO } from '../../shared/types';

const ACTIVE_STATUSES = new Set([
  'queued',
  'analyzing',
  'downloading',
  'processing',
  'finalizing',
]);

export type DownloadDeliveryStatus = 'transferring' | 'delivered' | 'failed' | 'expired';

export function hasActiveDownloadJobs(jobs: Pick<DownloadJobDTO, 'status'>[]): boolean {
  return jobs.some((job) => ACTIVE_STATUSES.has(job.status));
}

export function mergeDownloadJobs(
  incoming: DownloadJobDTO[],
  current: DownloadJobDTO[],
  autoSaveCandidateIds: Set<string>
): DownloadJobDTO[] {
  const byId = new Map(incoming.map((job) => [job.id, job]));
  for (const job of current) {
    if (autoSaveCandidateIds.has(job.id) && !byId.has(job.id)) {
      byId.set(job.id, job);
    }
  }
  return [...byId.values()].sort(
    (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)
  );
}

export interface DownloadTransferResult {
  status: DownloadDeliveryStatus | 'already-started';
  error?: Error;
}

class DownloadTransferError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

export async function transferDownloadOnce(
  jobId: string,
  fileName: string,
  startedJobIds: Set<string>,
  fetchFile: (id: string) => Promise<Response>,
  saveFile: (blob: Blob, name: string) => void,
  onStatusChange: (id: string, status: DownloadDeliveryStatus) => void
): Promise<DownloadTransferResult> {
  if (startedJobIds.has(jobId)) return { status: 'already-started' };

  startedJobIds.add(jobId);
  onStatusChange(jobId, 'transferring');
  try {
    const response = await fetchFile(jobId);
    if (!response.ok) {
      throw new DownloadTransferError(
        response.status === 410
          ? 'The temporary file has expired. Retry the download to create a new file.'
          : `The file transfer failed (HTTP ${response.status}). Use Save File to try again.`,
        response.status
      );
    }

    const blob = await response.blob();
    if (blob.size === 0) throw new Error('The server returned an empty download file.');
    saveFile(blob, fileName);
    onStatusChange(jobId, 'delivered');
    return { status: 'delivered' };
  } catch (value) {
    const error = value instanceof Error ? value : new Error('The file transfer failed.');
    const status: DownloadDeliveryStatus =
      value instanceof DownloadTransferError && value.statusCode === 410
        ? 'expired'
        : 'failed';
    onStatusChange(jobId, status);
    return { status, error };
  }
}
