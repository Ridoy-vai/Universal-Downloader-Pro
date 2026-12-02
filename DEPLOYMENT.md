# Free-First Deployment & Linux VPS Migration Guide

Universal Downloader Pro is architected so you can deploy and verify the **full SaaS platform for $0/month** (authentication, MongoDB Atlas persistence, 3-download anonymous visitor quota, rate limits, download history, advertisements, and Admin Console) before paying for a Linux VPS to run unrestricted `yt-dlp` and `FFmpeg` media jobs.

---

## 1. Architecture Overview

| Mode | `DEPLOYMENT_MODE` | `WORKER_MODE` | Queue Engine | Media Extraction |
| --- | --- | --- | --- | --- |
| **Local Windows PC** | `local` | `embedded` or `separate` | `embedded-async` or `bullmq-redis` | Full `yt-dlp.exe` + `ffmpeg.exe` on your PC |
| **Render Free (API Testing)** | `render-free` | `embedded` | `embedded-async` (or optional Upstash BullMQ) | Metadata & compatibility guardrails (`ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE=false` default) |
| **Production Linux VPS** | `vps` | `separate` (`server.ts` + `worker.ts`) | `bullmq-redis` (with `mongodb-poll` fallback) | Full Linux `yt-dlp` + `ffmpeg` worker process |

### Key Separation & Portability Guarantees
- **Frontend (`Vercel Free`)** connects to any API host via `NEXT_PUBLIC_API_URL` (also supports `VITE_API_URL`) with `credentials: 'include'`.
- **API Server (`server.ts`)** handles auth, quotas, ads, admin, metadata inspection, and queueing.
- **Background Worker (`worker.ts`)** executes `yt-dlp` and `FFmpeg` independently (`npm run start:worker`). On Render Free, heavy media execution is explicitly guarded and never fakes completion if the host terminates a process.
- **Health Check (`GET /api/health`)** reports `deploymentMode`, `databaseMode`, `queueMode`, `workerSeparated`, `redisCompatible`, `engineMode`, `mediaDownloadSupported`, and `limitations`.

---

## 2. MongoDB Atlas Free (M0) Setup

1. Create a free account at [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) and deploy an **M0 Free** cluster.
2. Under **Database Access**, create a database user with **Read and write to any database** permissions.
3. Under **Network Access**:
   - For Render Free + local testing, add `0.0.0.0/0` (or your VPS static IP once migrated).
4. Click **Connect -> Drivers** and copy your SRV URI:
   ```text
   mongodb+srv://<db_user>:<db_password>@cluster0.xxxxxx.mongodb.net/universal_downloader?retryWrites=true&w=majority
   ```
5. Put this value in `MONGODB_URI` on Render/VPS/local `.env` (never expose it in Vercel frontend variables).

The server waits for MongoDB initialization before listening. In production, `MONGODB_URI` is required; if a configured MongoDB connection or initialization fails, startup stops rather than switching to local JSON. Only non-production local development with no `MONGODB_URI` uses the JSON store. That local data is not automatically migrated to MongoDB. An authenticated administrator can check the active persistence mode and safe connection metadata at `GET /api/admin/persistence`; the response does not include credentials or user records.

Password reset email delivery uses Resend when both `RESEND_API_KEY` and `EMAIL_FROM` are configured. Use a sender address verified with the provider. Without both settings, password reset requests return a generic message that delivery is not configured, and no reset token is issued or returned by the API.

---

## 3. Upstash Redis Free Setup & BullMQ Compatibility

Upstash Free provides serverless Redis with a **500,000 commands/month** ceiling and `rediss://` TLS endpoints.

1. Create a free database at [Upstash](https://upstash.com/) and copy the **Node / ioredis TLS URL** (`rediss://default:...@...upstash.io:6379`).
2. Set in backend environment:
   ```env
   REDIS_URL=rediss://default:<token>@<endpoint>.upstash.io:6379
   REDIS_QUEUE_ENABLED=true
   ```
3. **Important Compatibility Notes**:
   - The adapter (`server/jobs/queueAdapter.ts`) sets `maxRetriesPerRequest: null`, `enableReadyCheck: false`, and automatic `tls: {}` for `rediss://`.
   - BullMQ workers issue continuous polling/blocking commands (`BZPOPMIN`). On Upstash Free, leave `REDIS_QUEUE_ENABLED=false` on Render Free unless actively testing queue compatibility, because continuous idle workers burn monthly Upstash command quota.
   - If Redis fails to connect or is disabled, the app **does not crash** — it falls back cleanly to `mongodb-poll` (when `WORKER_MODE=separate`) or `embedded-async` (single-node dev).

---

## 4. Render Free Backend Setup (API & Compatibility Testing)

1. Push this repository to GitHub.
2. In [Render](https://render.com/), choose **New -> Blueprint** (uses `/render.yaml`) OR **New -> Web Service**:
   - **Runtime**: Node
   - **Plan**: Free
   - **Build Command**: `npm ci && npm run build`
   - **Start Command**: `npm run start:api`
   - **Health Check Path**: `/api/health`
3. Configure Environment Variables (see `.env.render.example`):
   - `NODE_ENV=production`
   - `DEPLOYMENT_MODE=render-free`
   - `WORKER_MODE=embedded`
   - `ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE=false`
   - `MONGODB_URI=<your MongoDB Atlas M0 URI>`
   - `APP_URL=https://<your-render-service>.onrender.com`
   - `FRONTEND_URL=https://<your-vercel-app>.vercel.app`
   - `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_HMAC_SECRET` (64-char random hex)
   - Optional: `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` (Authorized Redirect URI: `https://<your-render-service>.onrender.com/api/auth/google/callback`)
4. Verify `https://<your-render-service>.onrender.com/api/health` returns JSON with `"ok": true` and `"deploymentMode": "render-free"`.

---

## 5. Vercel Free Frontend Setup

1. In [Vercel](https://vercel.com/), import the same GitHub repository.
2. Framework Preset: **Vite** (Output directory: `dist`, Build command: `npm run build`). `/vercel.json` is already included for React Router SPA rewrites.
3. Add Environment Variables (see `.env.vercel.example`):
   - `NEXT_PUBLIC_API_URL=https://<your-render-service>.onrender.com` (no trailing slash)
   - Optional: `VITE_ADSENSE_CLIENT_ID=ca-pub-xxxxxxxxxxxxxxxx`
4. Deploy. Update `FRONTEND_URL` on Render to match your exact `https://*.vercel.app` domain so CORS and Google OAuth redirects work with cookies enabled.

---

## 6. Local Development on Windows PC (`yt-dlp` + `FFmpeg`)

To test real multi-resolution MP4/MP3 extractions locally using your Windows hardware:

1. Install Node.js 20+ LTS.
2. Install `yt-dlp` and `FFmpeg` (via `winget` in PowerShell):
   ```powershell
   winget install yt-dlp.yt-dlp
   winget install Gyan.FFmpeg
   ```
   Or download `yt-dlp.exe` and `ffmpeg.exe` and point `YTDLP_PATH` / `FFMPEG_PATH` in `.env` (see `.env.windows.example`).
   `FFMPEG_PATH` is passed to yt-dlp as `--ffmpeg-location`; keep `ffprobe.exe` beside it or available on `PATH`. Completed outputs are resolved from yt-dlp's post-move path and validated for the expected container and media streams before they are offered for download. Physical output filenames are Windows-safe, preserve Unicode, and are limited to 150 characters including the extension; only the filename is shortened, not the displayed media title.
3. Copy `.env.windows.example` to `.env`:
   ```powershell
   copy .env.windows.example .env
   npm install
   ```
4. **Single-process dev mode** (`WORKER_MODE=embedded`):
   ```powershell
   npm run dev
   ```
5. **Separated worker testing on Windows** (`WORKER_MODE=separate` in `.env`):
   - Terminal 1 (API + Vite UI): `npm run dev`
   - Terminal 2 (Media Worker): `npm run worker`
6. Cancellation terminates the yt-dlp process tree (`taskkill /T /F` on Windows) and only cleans partial output after the worker process exits. Separate workers observe cancellation from the database.
7. Completed files are streamed from the authenticated file endpoint. The app attempts one automatic browser download for jobs started in the current page; keep **Save File** as the manual fallback. Browsers do not provide a reliable event confirming that a download was saved, so the UI reports **Saving** rather than claiming **Saved**.

### Downloader API Rate Limits

| Operation | Limit |
| --- | --- |
| Metadata extraction | 30 requests / 5 minutes |
| Single download creation | 30 requests / 5 minutes |
| Batch creation | 5 requests / 5 minutes |
| Retry | 20 requests / 5 minutes |
| Job status, quota, and capabilities polling | 1,200 requests / 5 minutes |
| Cancellation | 60 requests / 5 minutes, independent of other limits |
| File streaming | 30 requests / 5 minutes |
| History | 120 requests / 5 minutes |

Rate-limited responses include a `Retry-After` header and a JSON retry delay. The UI polls job status every two seconds with only one request in flight.

---

## 7. Free-Tier Limitations Matrix

| Service | Free-Tier Ceiling | Impact on Universal Downloader Pro |
| --- | --- | --- |
| **Render Free** | 512 MB RAM, 0.1 CPU, 15-min idle spin-down, ephemeral disk, no permanent background worker | Cannot reliably run `yt-dlp` + `FFmpeg` 1080p/4K merges without OOM (`SIGKILL`) or HTTP timeouts. `render-free` blocks media extraction by default (`503` clear message) while keeping Auth, Quotas, Metadata Inspect, History, Ads, and Admin active. Even if `ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE=true`, batches/playlists are blocked, quality is capped at `720p`, `JOB_TIMEOUT_MS=90000`, and files disappear on instance sleep. |
| **Vercel Free** | Static SPA / serverless timeout limits | Serves only the React frontend (`dist/`). Never runs `yt-dlp` or `FFmpeg`. |
| **MongoDB Atlas M0** | 512 MB storage, 500 connections | Easily stores users, visitors, jobs metadata, history, ads, and plans for free testing. |
| **Upstash Redis Free** | 500k commands/month, 256 MB | Compatible with BullMQ over `rediss://`, but an idle continuous worker consumes polling commands. Recommended only when actively processing jobs or on VPS Redis. |

---

## 8. Paid Linux VPS Migration Guide (Ubuntu 24.04 LTS)

When ready for unrestricted 1080p/4K/playlist/batch extraction:

1. **Install system dependencies on Ubuntu VPS**:
   ```bash
   sudo apt update && sudo apt install -y ffmpeg nginx certbot python3-certbot-nginx redis-server curl
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs
   sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
   sudo chmod a+rx /usr/local/bin/yt-dlp
   sudo npm install -g pm2
   ```
2. **Clone, configure, and build**:
   ```bash
   git clone <your-repo-url> /var/www/universal-downloader-pro
   cd /var/www/universal-downloader-pro
   cp .env.vps.example .env
   # Edit .env with your MongoDB Atlas URI, domains, and generated 64-hex secrets
   npm ci && npm run build
   ```
3. **Run separated API and Worker under PM2**:
   ```bash
   pm2 start npm --name "udp-api" -- run start:api
   pm2 start npm --name "udp-worker" -- run start:worker
   pm2 save && pm2 startup
   ```
4. **Configure Nginx reverse proxy (`/etc/nginx/sites-available/api.yourdomain.com`)**:
   ```nginx
   server {
       server_name api.yourdomain.com;
       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_read_timeout 300s;
       }
   }
   ```
   Enable HTTPS with `sudo certbot --nginx -d api.yourdomain.com`, then update Vercel's `NEXT_PUBLIC_API_URL=https://api.yourdomain.com` and redeploy Vercel.

---

## 9. Verification & Test Instructions

1. **Run unit tests** (URL validation, SSRF IP blocking, hosting capability guardrails, synthetic process-tree termination, independent rate limits, and Unicode filename limits):
   ```bash
   npm test
   ```
2. **Verify API health endpoint**:
   ```bash
   curl -s http://localhost:3000/api/health
   ```
3. **Verify cross-origin auth & anonymous quota**:
   - Open your Vercel (or local) URL, verify header badge shows `3 / 3 free left`.
   - Inspect a public YouTube/Vimeo URL. On Render Free (`render-free`), verify clicking Download reports the explicit Render Free compatibility error cleanly instead of faking success. On Windows Local / Linux VPS, verify MP4/MP3 extraction reaches `Completed`, decrements quota (`2 / 3`), and starts the browser download; use **Save File** if automatic saving is blocked.
   - Claim the first Admin account at `/admin` and verify Overview shows the active `deploymentMode`, `queueMode`, and `databaseMode`.
