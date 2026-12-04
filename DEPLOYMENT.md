# Free-First Deployment & Linux VPS Migration Guide

Universal Downloader Pro is architected so you can deploy and verify the **full SaaS platform for $0/month** (authentication, MongoDB Atlas persistence, 3-download anonymous visitor quota, rate limits, download history, advertisements, and Admin Console) before paying for a Linux VPS to run unrestricted `yt-dlp` and `FFmpeg` media jobs.

---

## 1. Architecture Overview

| Mode | `DEPLOYMENT_MODE` | `WORKER_MODE` | Queue Engine | Media Extraction |
| --- | --- | --- | --- | --- |
| **Local Windows PC** | `local` | `embedded` or `separate` | `embedded-async` or `bullmq-redis` | Full `yt-dlp.exe` + `ffmpeg.exe` on your PC |
| **Render Free (bounded extraction test)** | `render-free` | `embedded` | `embedded-async` | Single, tightly capped job when the explicit media opt-in is enabled; no reliability guarantee |
| **Render paid (single service)** | `render-paid` | `embedded` | `embedded-async` (or optional Upstash BullMQ) | Linux yt-dlp + FFmpeg + FFprobe; temporary files stay on the same service |
| **Production Linux VPS** | `vps` | `separate` (`server.ts` + `worker.ts`) | `bullmq-redis` (with `mongodb-poll` fallback) | Full Linux `yt-dlp` + `ffmpeg` worker process |

### Key Separation & Portability Guarantees
- **Frontend (`Vercel Free`)** connects to any API host via `NEXT_PUBLIC_API_URL` (also supports `VITE_API_URL`) with `credentials: 'include'`.
- **API Server (`server.ts`)** handles auth, quotas, ads, admin, metadata inspection, and queueing.
- **Background Worker (`worker.ts`)** executes `yt-dlp` and `FFmpeg` independently (`npm run start:worker`). Render Free uses its embedded worker, a single-job cap, strict file/time limits, and output validation; a host restart can still interrupt a job.
- **Health Check (`GET /api/health`)** reports `deploymentMode`, `databaseMode`, `queueMode`, `workerSeparated`, `redisCompatible`, `engineMode`, `mediaDownloadSupported`, and `limitations`.
- The server and worker log their OS, Node.js and media-tool versions, plus the temporary directory write-check result at startup. The public health endpoint exposes tool availability/version and a storage-writable boolean, not executable paths or the storage directory. Administrators can inspect the directory, storage counts, and write status at `GET /api/admin/storage`.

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

## 4. Render Free Backend Setup (including bounded extraction tests)

1. Push this repository to GitHub.
2. In [Render](https://render.com/), choose **New -> Blueprint** (uses `/render.yaml`) OR **New -> Web Service**:
   - **Runtime**: Node
   - **Plan**: Free
   - **Build Command**: `npm ci && npm run render:install-tools && npm run build`
   - **Start Command**: `npm run start:api`
   - **Health Check Path**: `/api/health`
3. Configure these values individually in the Render service's Environment settings. Do not upload `.env` or commit it to Git:
   - `NODE_ENV=production`
   - `DEPLOYMENT_MODE=render-free`
   - `WORKER_MODE=embedded`
   - `ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE=true`
   - `JOB_TIMEOUT_MS=90000`
   - `MAX_FILE_SIZE_MB=50`
   - `TEMP_DOWNLOAD_TTL_MINUTES=15`
   - `TEMP_DOWNLOAD_CLEANUP_INTERVAL_MINUTES=2`
   - `YTDLP_VERSION=2026.11.23`
   - `YTDLP_PATH=.render-tools/yt-dlp`
   - `FFMPEG_PATH=ffmpeg`
   - `FFPROBE_PATH=ffprobe`
   - `REDIS_QUEUE_ENABLED=false`
   - `MONGODB_URI=<your MongoDB Atlas M0 URI>`
   - `APP_URL=https://<your-render-service>.onrender.com`
   - `FRONTEND_URL=https://<your-vercel-app>.vercel.app`
   - `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_HMAC_SECRET` (64-char random hex)
   - Optional: `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` (Authorized Redirect URI: `https://<your-render-service>.onrender.com/api/auth/google/callback`)
   - If configured locally and needed in production: `RESEND_API_KEY` + `EMAIL_FROM`, and `REDIS_URL` (keep `REDIS_QUEUE_ENABLED=false` for the Free Blueprint). `TEMP_DOWNLOADS_DIR` is optional; do not transfer a Windows path.
   - Render assigns `PORT`. Do not copy any `VITE_*` or `NEXT_PUBLIC_*` values into the backend service; those are frontend build settings.
4. Verify `https://<your-render-service>.onrender.com/api/health` returns JSON with `"ok": true` and `"deploymentMode": "render-free"`.

### Render Free media toolchain and enforced limits

The Render Blueprint uses Render's **native Node runtime**, not a Docker image. Render's [native Debian runtime](https://render.com/docs/native-runtimes) provides FFmpeg at build and runtime; its FFmpeg package also provides FFprobe. During the Linux build, `npm run render:install-tools` downloads the official yt-dlp Linux release selected by `YTDLP_VERSION` from `render.yaml`, verifies it against the release's published SHA-256 manifest, and installs it under `.render-tools/`. The build verifies that both `ffmpeg` and `ffprobe` are available; deployment fails early if any tool is missing. yt-dlp is installed once per build, never per download request. The application resolves platform-native executable names and supports `YTDLP_PATH`, `FFMPEG_PATH`, and `FFPROBE_PATH`; blank values use PATH discovery. The Blueprint supplies Linux defaults, and no Windows path is used on Render.

The checked-in Free Blueprint explicitly opts into **best-effort bounded extraction**. This only makes the process executable; it is not evidence that a download will succeed on Render. It is constrained to:

- One active job across the whole service (additional starts receive HTTP 429); no batch or playlist jobs.
- MP4 up to 480p, with `best` and higher qualities rejected. MP3 remains available subject to the same size/time constraints.
- A hard 90-second process timeout, 50 MB final output ceiling, and 150 MB temporary per-job directory ceiling. Temporary files expire after at most 15 minutes; cleanup runs at most every 2 minutes.
- `WORKER_MODE=embedded` and no Redis dependency. The Render Free Blueprint configures `ALLOW_MEDIA_EXECUTION_ON_RENDER_FREE=true`; this guard can still be disabled with `false`.

These are application limits, **not Render guarantees**. Render Free has 512 MB RAM and 0.1 CPU, sleeps after 15 minutes without inbound traffic, loses filesystem changes on sleep/restart/redeploy, and can restart a service at any time. A cold start takes about a minute. A 90-second app timeout does not guarantee Render will keep the process alive for 90 seconds; FFmpeg merging, provider throttling, network delays, OOM termination, or filesystem loss can make a job fail. The client polling the job keeps inbound traffic active during an open session, but closing the browser or a connection loss does not keep a Free instance alive. MongoDB Atlas keeps metadata/history, not media or process state. The downloader only marks success after yt-dlp exits successfully, a final file is found, FFprobe validates it, and the file size is within the limit.

The script pins and checksum-verifies yt-dlp once during each build. To update it, change `YTDLP_VERSION` in `render.yaml` to an official stable release tag and redeploy. `YTDLP_PATH=.render-tools/yt-dlp`, `FFMPEG_PATH=ffmpeg`, and `FFPROBE_PATH=ffprobe` are configured by the Blueprint. Do not add a separate worker or Redis service for Free; the embedded worker shares the API instance's temporary filesystem.

On Windows, leave these paths blank to discover tools from `PATH`, or set paths to your existing `yt-dlp.exe`, `ffmpeg.exe`, and `ffprobe.exe` installations in `.env`. A configured path is validated at startup and takes precedence over PATH. FFprobe is discovered beside configured FFmpeg when possible, then from PATH.

Render Free media extraction is an experimental compatibility path only. This repository does not claim that Render Free can complete any particular download; confirm with a real deployment and a real supported media URL before relying on it.

---

## 5. Vercel Free Frontend Setup

1. In [Vercel](https://vercel.com/), import the same GitHub repository.
2. Framework Preset: **Vite** (Output directory: `dist`, Build command: `npm run build`). `/vercel.json` is already included for React Router SPA rewrites.
3. Add frontend build variables individually in Vercel's Environment Variables settings. Do not upload the backend `.env` file:
   - `NEXT_PUBLIC_API_URL=https://<your-render-service>.onrender.com` (no trailing slash)
   - Or use `VITE_API_URL` instead; the frontend reads both names.
   - `VITE_AD_MODE=test` for test placeholders, or `disabled` to show no ads.
   - `VITE_ADSENSE_CLIENT_ID` only when building with `VITE_AD_MODE=adsense`.
   - Optional `VITE_AD_SLOT_*` values only when using manual display units.
   - Never add MongoDB, JWT, cookie, OAuth client-secret, Resend, or Redis credentials to Vercel. Only the API URL, ad mode, public AdSense publisher ID, and public ad slot IDs belong in frontend build settings.
4. Deploy. Update `FRONTEND_URL` on Render to match your exact `https://*.vercel.app` domain so CORS and Google OAuth redirects work with cookies enabled.

### Advertisement Modes and AdSense Setup

The advertisement provider is configured in the frontend build environment. `VITE_` values are public client-side configuration, not secrets. Do not put backend credentials in these variables.

- **Local test placeholders**: set `VITE_AD_MODE=test` in the local `.env`. The layouts are clearly marked `TEST ADVERTISEMENT`; they have no links, do not load Google's script, and do not record impressions or clicks.
- **Disable ads**: set `VITE_AD_MODE=disabled`, or disable advertisements globally / individual placements in the admin Advertisement controls. Admins can choose `environment`, `disabled`, `test`, or `adsense` as a runtime override. To keep test mode isolated, an admin override cannot activate AdSense unless the frontend was built with `VITE_AD_MODE=adsense`.
- **Prepare Auto Ads**: after Google approves the account and the exact domain, set `VITE_AD_MODE=adsense` and `VITE_ADSENSE_CLIENT_ID=ca-pub-...`. Then, in the AdSense dashboard, add/verify the domain and enable **Auto ads** for that site. In the Admin Console's Advertisements tab, enable global ads and **Google AdSense Auto Ads**. Auto Ads uses only that publisher ID; no `VITE_AD_SLOT_*` value is required. The app injects the official script once when an eligible Privacy or Terms route is reached, subject to consent and placement settings. Google chooses whether and where eligible ads serve; the app does not guarantee an impression or exact placement.

- Set AdSense **Page exclusions** for every non-approved route, including `/`, `/contact`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/dashboard`, `/history`, `/settings`, `/subscription`, and `/admin`. The script remains loaded after SPA navigation, so route-based script injection alone cannot guarantee exclusions on later client-side routes. Keep only the content-bearing pages you have reviewed eligible. Use AdSense **Excluded areas** and disable overlay, anchor, vignette, side-rail, or intent-driven formats wherever they could overlap controls or interrupt the downloader experience.

- **Post-download ads are intentionally not implemented.** A completion/transfer state is a task flow rather than a dedicated content page, and turning it into an ad transition risks violating the prohibition on ads on non-content pages or creating accidental clicks around download controls. Google's placement guidance also prohibits ads shown as a timed gate before downloads. The compliant alternative in this app is to keep the completion flow ad-free and use eligible ads only on reviewed, content-bearing informational pages, with clear separation from interactive controls.

- **Manual display units (optional)**: if Auto Ads is disabled, configure responsive ad units with the corresponding slot IDs:
  ```env
  VITE_AD_SLOT_HOME_TOP=
  VITE_AD_SLOT_HOME_SIDEBAR=
  VITE_AD_SLOT_HOME_MIDDLE=
  VITE_AD_SLOT_HOME_BOTTOM=
  VITE_AD_SLOT_PRIVACY_BOTTOM=
  VITE_AD_SLOT_TERMS_BOTTOM=
  ```

  Missing publisher or manual slot IDs leave the corresponding unit unrendered. The official AdSense script is added only when Auto Ads is eligible or a configured manual placement is rendered, and only once per page. Changing these values requires rebuilding/redeploying the frontend. The IDs are visible to site visitors by design; never store private keys or account credentials in `VITE_` values. If you use manual units, disable Auto Ads in the AdSense account to avoid Google placing additional ads outside this app's manual placements.

Google must separately approve the AdSense account and domain, enable Auto ads for the site, and review the site's content and placements. Ads may not serve immediately even after approval. Auto Ads placements are ultimately controlled by Google and the account configuration; keep page exclusions and verify placement compliance before launch. No real AdSense serving, impressions, or revenue are simulated or guaranteed here. Local test placeholders are not Google test ads and should not be used to test real AdSense delivery.

---

## 6. Local Development on Windows PC (`yt-dlp` + `FFmpeg`)

To test real multi-resolution MP4/MP3 extractions locally using your Windows hardware:

1. Install Node.js 20+ LTS.
2. Install `yt-dlp` and `FFmpeg` (via `winget` in PowerShell):
   ```powershell
   winget install yt-dlp.yt-dlp
   winget install Gyan.FFmpeg
   ```
   Or download `yt-dlp.exe` and `ffmpeg.exe` and point `YTDLP_PATH` / `FFMPEG_PATH` in the existing local `.env`.
   `FFMPEG_PATH` is passed to yt-dlp as `--ffmpeg-location`; keep `ffprobe.exe` beside it or available on `PATH`. Completed outputs are resolved from yt-dlp's post-move path and validated for the expected container and media streams before they are offered for download. Physical output filenames are Windows-safe, preserve Unicode, and are limited to 150 characters including the extension; only the filename is shortened, not the displayed media title.
3. Keep the existing `.env` as the only local environment file; edit it only when a local setting needs to change. Never copy it into Git:
   ```powershell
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
7. Media output is written to a temporary directory outside the source tree. By default this is the OS temporary directory under `universal-downloader-pro/downloads`; set `TEMP_DOWNLOADS_DIR` to choose another location, `TEMP_DOWNLOAD_TTL_MINUTES` to configure file retention (default 30), and `TEMP_DOWNLOAD_CLEANUP_INTERVAL_MINUTES` to configure cleanup frequency (default 5). Completed media is removed after the server finishes streaming it to the browser. Interrupted transfers retain the file for manual **Save File** retries until TTL cleanup. Failed and cancelled job files are removed by the worker, and startup cleanup removes old orphan job directories without touching unrelated directories.
8. Completed files are streamed from the authenticated file endpoint. The app attempts one automatic browser download for jobs started in the current page; keep **Save File** as the manual fallback. Browsers do not provide a reliable event confirming that a download was saved, so the UI reports **Saving** rather than claiming **Saved**. Download history and job metadata remain in MongoDB independently of the temporary media files.
9. Render Free does not provide persistent disk storage. Temporary files can disappear when an ephemeral instance restarts, redeploys, or sleeps; this implementation does not assume persistent storage or guarantee a file remains available on that host.
10. An authenticated administrator can inspect temporary storage counts and cleanup status at `GET /api/admin/storage`. The configured server path is returned only from this admin-protected endpoint.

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
| **Render Free** | 512 MB RAM, 0.1 CPU, 15-min idle spin-down, ephemeral disk, service can restart at any time | The Blueprint opts into best-effort extraction with one active single-file job, 480p max, 50 MB output, 150 MB temporary job data, and a 90-second process timeout. No batch/playlist jobs. OOM kills, provider throttling, cold starts, sleep, and filesystem loss can still interrupt jobs; these caps do not guarantee completion. |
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
   # Create /var/www/universal-downloader-pro/.env directly on the VPS and enter
   # the backend settings using a secure editor; do not copy it into the repository.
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
   - Inspect a supported public media URL. The Render Free Blueprint opts into a bounded real extraction attempt; verify a job reaches `Completed` only after a validated output file exists and is available for streaming. Failures, timeouts, missing binaries, or host termination must remain failed rather than completed. This is a deployment check, not covered by the local mocked tests.
   - Claim the first Admin account at `/admin` and verify Overview shows the active `deploymentMode`, `queueMode`, and `databaseMode`.
