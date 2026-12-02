# Universal Downloader Pro

Full-stack media extraction SaaS platform built with React, TypeScript, Tailwind CSS, Express.js, Mongoose (MongoDB Atlas), optional BullMQ + Redis, `yt-dlp`, and `FFmpeg`.

## Highlights
- **3-Download Anonymous Quota**: Backend HMAC-signed `HttpOnly` cookie (`udp_anon`) + MongoDB persistence across refreshes, gating additional downloads with a registration/login modal.
- **Full Auth & RBAC**: Register, login, forgot/reset password, email verification, Google OAuth 2.0, JWT access + rotating refresh tokens, logout all devices, and first-run `/admin` bootstrap claim.
- **Downloader Workspace**: Automatic platform detection, metadata & available format inspection, MP4/MP3 selection, playlists, batch queue, progress/speed/ETA tracking, cancel, and retry.
- **6 Advertisement Zones & Admin Console**: Header, homepage banner, between sections, sidebar, footer, and user dashboard placements with impression/click analytics, AdSense support, and user/plan/limit controls.
- **Free-First Architecture**: Separated API (`server.ts`) and media worker (`worker.ts`), `NEXT_PUBLIC_API_URL` / `VITE_API_URL` support for Vercel Free, Render Free compatibility guardrails, MongoDB Atlas Free, optional Upstash Redis Free, Windows local dev, and Linux VPS migration.

## Quick Start

```bash
npm install
npm test
npm run dev
```

For separated worker mode:
```bash
# Terminal 1
npm run dev
# Terminal 2
npm run worker
```

See [DEPLOYMENT.md](./DEPLOYMENT.md) for complete Vercel Free, Render Free, MongoDB Atlas, Upstash Redis, Windows local setup, free-tier limitations, and Linux VPS migration instructions.
