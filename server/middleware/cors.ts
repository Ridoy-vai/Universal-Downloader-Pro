import cors from 'cors';
import type { RequestHandler } from 'express';

const PRODUCTION_FRONTEND_ORIGIN = 'https://universal-downloader-pro.vercel.app';

function normalizeOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function createCorsMiddleware(config: {
  appUrl?: string;
  frontendUrl?: string;
}): RequestHandler {
  const allowedOrigins = new Set(
    [PRODUCTION_FRONTEND_ORIGIN, normalizeOrigin(config.appUrl), normalizeOrigin(config.frontendUrl)]
      .filter((origin): origin is string => origin !== null)
  );

  const corsHandler = cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }

      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        callback(null, false);
        return;
      }

      const isLocalhost =
        parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1';
      callback(null, isLocalhost || allowedOrigins.has(parsedOrigin.origin));
    },
    credentials: true,
    optionsSuccessStatus: 204,
    preflightContinue: false,
  });

  return (req, res, next) => {
    corsHandler(req, res, (error) => {
      if (error) {
        next(error);
        return;
      }
      if (req.method === 'OPTIONS' && !res.headersSent) {
        res.sendStatus(204);
        return;
      }
      next();
    });
  };
}
