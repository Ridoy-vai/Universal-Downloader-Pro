import type { MediaFormat } from '../../shared/types';
import { sanitizeFilename } from './ssrf';

export const MAX_GENERATED_FILENAME_LENGTH = 150;
const JOB_ID_SUFFIX_LENGTH = 10;
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function truncateAtGraphemeBoundary(value: string, maxCodeUnits: number): string {
  let truncated = '';
  for (const { segment } of graphemeSegmenter.segment(value)) {
    if (truncated.length + segment.length > maxCodeUnits) break;
    truncated += segment;
  }
  return truncated;
}

export function createOutputFilename(
  title: string,
  quality: string,
  format: MediaFormat,
  jobId: string
): string {
  const safeTitle = sanitizeFilename(title, 'download');
  const safeQuality = sanitizeFilename(quality, 'best');
  const extension = format === 'mp3' ? 'mp3' : 'mp4';
  const shortName = `${safeTitle}_${safeQuality}.${extension}`;
  if (shortName.length <= MAX_GENERATED_FILENAME_LENGTH) return shortName;

  const safeJobId = Array.from(jobId)
    .filter((character) => /[A-Za-z0-9]/.test(character))
    .join('');
  const jobSuffix = safeJobId.slice(-JOB_ID_SUFFIX_LENGTH) || 'job';
  const filenameSuffix = `_${safeQuality}_${jobSuffix}.${extension}`;
  const titleBudget = MAX_GENERATED_FILENAME_LENGTH - filenameSuffix.length;
  const shortenedTitle = truncateAtGraphemeBoundary(safeTitle, titleBudget);

  return `${shortenedTitle}${filenameSuffix}`;
}
