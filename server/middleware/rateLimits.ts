import rateLimit, { type AugmentedRequest } from 'express-rate-limit';

function createOperationLimiter(
  windowMs: number,
  max: number,
  message: string
) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      const resetTime = (req as AugmentedRequest).rateLimit?.resetTime?.getTime();
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil(((resetTime ?? Date.now() + windowMs) - Date.now()) / 1000)
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: `${message} Retry in ${retryAfterSeconds} seconds.`,
        code: 'RATE_LIMITED',
        retryAfterSeconds,
      });
    },
  });
}

export const metadataExtractionLimiter = createOperationLimiter(
  5 * 60 * 1000,
  30,
  'Metadata extraction limit reached.'
);
export const downloadCreationLimiter = createOperationLimiter(
  5 * 60 * 1000,
  30,
  'Download creation limit reached.'
);
export const batchCreationLimiter = createOperationLimiter(
  5 * 60 * 1000,
  5,
  'Batch download limit reached.'
);
export const retryLimiter = createOperationLimiter(
  5 * 60 * 1000,
  20,
  'Download retry limit reached.'
);
export const pollingLimiter = createOperationLimiter(
  5 * 60 * 1000,
  1200,
  'Download status request limit reached.'
);
export const cancellationLimiter = createOperationLimiter(
  5 * 60 * 1000,
  60,
  'Cancellation request limit reached.'
);
export const fileDownloadLimiter = createOperationLimiter(
  5 * 60 * 1000,
  30,
  'File download request limit reached.'
);
export const historyLimiter = createOperationLimiter(
  5 * 60 * 1000,
  120,
  'Download history request limit reached.'
);
export const historyDeletionLimiter = createOperationLimiter(
  5 * 60 * 1000,
  30,
  'History deletion limit reached.'
);
export const forgotPasswordLimiter = createOperationLimiter(
  15 * 60 * 1000,
  5,
  'Password reset request limit reached.'
);
export const resetPasswordLimiter = createOperationLimiter(
  15 * 60 * 1000,
  10,
  'Password reset verification limit reached.'
);
