import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { createServer as createViteServer } from 'vite';
import { ENV, RUNTIME_TOOL_STATUS } from './server/config/env';
import { downloadQueue } from './server/jobs/downloadQueue';
import {
  closeQueueAdapter,
  getCapabilities,
  initQueueAdapter,
} from './server/jobs/queueAdapter';
import { resolveActor, verifyCsrfHeader } from './server/middleware/auth';
import adminRoutes from './server/routes/admin';
import adsRoutes from './server/routes/ads';
import authRoutes from './server/routes/auth';
import contactRoutes from './server/routes/contact';
import downloadsRoutes from './server/routes/downloads';
import plansRoutes from './server/routes/plans';
import { repo, safeDatabaseErrorDetails } from './server/services/repository';

async function bootstrapServer() {
  await repo.init();
  if (!ENV.RESEND_API_KEY || !ENV.EMAIL_FROM) {
    console.warn(
      '[Auth] Password reset email delivery is not configured; forgot-password links cannot be delivered.'
    );
  }
  await initQueueAdapter();
  await downloadQueue.startCleanupLoop();
  downloadQueue.startEmbeddedWorkerIfNeeded();

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false, // Allow AI Studio preview iframe embedding
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        try {
          const parsed = new URL(origin);
          const allowedFrontendOrigin = ENV.FRONTEND_URL
            ? new URL(ENV.FRONTEND_URL).origin
            : null;
          if (
            parsed.hostname === 'localhost' ||
            parsed.hostname === '127.0.0.1' ||
            parsed.origin === ENV.APP_URL ||
            (allowedFrontendOrigin && parsed.origin === allowedFrontendOrigin) ||
            parsed.hostname.endsWith('.vercel.app') ||
            parsed.hostname.endsWith('.run.app')
          ) {
            callback(null, true);
            return;
          }
        } catch {
          // fall through
        }
        callback(new Error('Not allowed by CORS policy'));
      },
      credentials: true,
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again shortly.' },
  });

  const adLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ...getCapabilities(),
      tempStorageWritable: downloadQueue.getStorageWritable(),
    });
  });

  app.use('/api', verifyCsrfHeader, resolveActor);
  app.use('/api/auth', authLimiter, authRoutes);
  app.use('/api/downloader', downloadsRoutes);
  app.use('/api/ads', adLimiter, adsRoutes);
  app.use('/api/plans', plansRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/contact', contactRoutes);

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Error handler
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('[Server Error]', safeDatabaseErrorDetails(err));
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  if (ENV.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output missing.');
      }
    });
  }

  const httpServer = app.listen(ENV.PORT, '0.0.0.0', () => {
    const caps = getCapabilities();
    console.log(
      `[Universal Downloader Pro] Listening on http://0.0.0.0:${ENV.PORT} (Mode: ${caps.deploymentMode}, DB: ${caps.databaseMode}, Queue: ${caps.queueMode}, Worker: ${ENV.WORKER_MODE}, Engine: ${caps.engineMode})`
    );
    console.info(
      `[Runtime] OS=${RUNTIME_TOOL_STATUS.platform} Node=${RUNTIME_TOOL_STATUS.nodeVersion} ` +
        `yt-dlp=${RUNTIME_TOOL_STATUS.ytDlp.version || 'unavailable'} ` +
        `FFmpeg=${RUNTIME_TOOL_STATUS.ffmpeg.version || 'unavailable'} ` +
        `FFprobe=${RUNTIME_TOOL_STATUS.ffprobe.version || 'unavailable'}`
    );
    console.info(
      `[Storage] Temporary directory=${ENV.DOWNLOADS_DIR} writable=${downloadQueue.getStorageWritable()}`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`[Server] Received ${signal}; stopping new requests and active jobs.`);
    const serverClosed = new Promise<void>((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
    const forceCloseTimer = setTimeout(() => {
      httpServer.closeAllConnections();
    }, 30_000);
    forceCloseTimer.unref();
    try {
      await downloadQueue.stopWorkers();
      await serverClosed;
      await closeQueueAdapter();
      process.exit(0);
    } catch (error) {
      console.error('[Server] Graceful shutdown failed:', error);
      process.exit(1);
    } finally {
      clearTimeout(forceCloseTimer);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrapServer().catch((err) => {
  console.error('Fatal server startup failure:', err);
  process.exit(1);
});
