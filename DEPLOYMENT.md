# TripSplit Deployment Guide

## 1. Set Up Cloudflare D1 Database Schema

Run this once to create the tables on your remote D1 database (`tripspilt`):

```bash
npx wrangler login
npx wrangler d1 execute tripspilt --remote --file=worker/schema.sql
```

*(For local testing only, replace `--remote` with `--local`.)*

## 2. Deploy the Cloudflare Worker API

From the project root:

```bash
npx wrangler deploy --config worker/wrangler.toml
```

Copy the deployed Worker URL printed by Wrangler (for example, `https://tripsplit-api.<your-subdomain>.workers.dev`).

Verify the database connection and schema:

```bash
curl https://tripsplit-api.<your-subdomain>.workers.dev/api/health
```

Expected response:

```json
{"ok":true,"db":"connected"}
```

## 3. Configure Frontend Environment Variable

Set this build-time variable in your hosting provider (Cloudflare Pages, Vercel, Netlify, or AI Studio) — **never** commit secret keys to frontend env vars:

```env
VITE_D1_API_URL=https://tripsplit-api.<your-subdomain>.workers.dev
```

Build the frontend:

```bash
npm run build
```

Deploy the `dist/` directory (for example, `npx wrangler pages deploy dist`).

## 4. Allow Your Production Domain in CORS

In `worker/wrangler.toml`, add your exact deployed frontend URL to `ALLOWED_ORIGIN` (comma-separated, no trailing slash):

```toml
ALLOWED_ORIGIN = "http://localhost:3000,https://your-production-domain.com"
```

Then redeploy the Worker:

```bash
npx wrangler deploy --config worker/wrangler.toml
```

## 5. Pre-Launch Checklist

- `GET /api/health` returns `{"ok":true,"db":"connected"}`.
- Create an account and confirm it saves in D1.
- Create a trip while online and confirm a **Share Code** is generated automatically.
- Open `https://your-production-domain.com/?view=<SHARE_CODE>` in an incognito window to verify the **Read-Only Web View** loads live data with no edit controls.
- Sign in on a second device/browser and confirm your cloud trips load automatically.
- Confirm `npm run lint`, `npm test`, and `npm run build` all pass.
