# Schultz Storage

Public website and owner admin dashboard for Schultz Storage (Richmond, TX). The existing Vite/React/Tailwind marketing site is preserved, with a protected `/admin/*` owner dashboard and a serverless Node API under `/api/*` backed by a free Supabase project.

## What's here

- **Public website** — existing React/Tailwind site with hero search, size finder, space planner, unit explorer, inquiry forms, assistant, and contact section. When the backend is configured, it reads live availability from `GET /api/public/catalog`, subscribes to Supabase Realtime on `public.public_availability` with 60-second polling fallback, submits reservations via `POST /api/public/reservations` (idempotent, validated, rate-limited; success shown only after the database commit), and sends first-party cookieless page/listing analytics via `POST /api/public/track`. Without backend configuration it falls back to the existing static content; no admin or inventory data is mocked.
- **Owner dashboard** — React Router app at `/admin/*` with six sections: Dashboard, Storage Units, Reservations, Customers, Analytics, Settings. Signs in with username + password + TOTP MFA (two-step verification can be toggled in **Settings → Account security**), no public signup.
- **API** — `api/[...path].js` is the Vercel serverless catch-all for `/api/*`; `vite.config.js` attaches the same `server/app.js` handler locally in dev and preview. Business rules live in `server/` and in transactional `SECURITY DEFINER` PostgreSQL RPCs under `supabase/migrations/`.

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | Vite, React, React Router, Tailwind CSS, Recharts, Lucide icons, Zod |
| API | Serverless Node (Vercel function `api/[...path].js`, local Vite middleware) |
| Database / Auth / Realtime | Supabase Free plan (Postgres, Auth MFA, Realtime, RLS) |
| Optional email | Resend free tier for branded password-reset emails |
| Analytics | First-party cookieless (`analytics_events`, daily salted visitor hash; no raw IP stored) |

Local verification requires no paid services. Use Supabase Free and a hosting plan that permits commercial use for the live business site.

## Quick start

```bash
npm install
npm run dev          # Vite + local /api middleware
```

Without Supabase environment variables, the public site renders its existing static content and `/admin` shows a "connect the admin backend" state. To make it live, follow [docs/SETUP.md](docs/SETUP.md): create a free Supabase project, apply migrations in order, set server environment variables, and run the owner provisioning command.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite dev server with local `/api/*` handler |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Preview the built app with local `/api/*` handler |
| `npm test` | Vitest suite: database migrations, RLS, reservation lifecycle and server helpers in an in-memory Postgres (PGlite) |
| `npm run verify` | Playwright end-to-end check of the production build (run `npm run build` first) |
| `npm run demo` | Record demo artifacts (existing public-site script) |
| `npm run provision:admin` | One-time owner provisioning, printing a private `/admin/setup?token=...` link (needs `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `OWNER_EMAIL`, `OWNER_USERNAME`) |

## Environment variables

See [docs/SETUP.md](docs/SETUP.md#4-environment-variables) for the full table and [docs/SECURITY.md](docs/SECURITY.md#secrets-handling) for secret handling rules. Required for a connected backend: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` (or public key aliases), and `ADMIN_SESSION_SECRET` (at least 32 characters). Optional: `APP_ORIGIN`, `RESEND_API_KEY`, `RESEND_FROM`. Owner provisioning (run locally, never deployed) also reads `OWNER_EMAIL`, `OWNER_USERNAME`, optionally `OWNER_NAME` and `SETUP_TTL_MINUTES`. The old `VITE_LEAD_ENDPOINT` is retired: public forms now submit to `/api/public/reservations` and fall back to a pre-written email only when the backend is not configured. Only `VITE_`-prefixed values reach the browser; the service-role key is server-only. The old `.env.local` Firebase config is ignored and retired — do not commit or reuse `.env.local`.

## Project structure

```text
api/[...path].js              Vercel catch-all for /api/*
server/                       Node API: config, auth, admin, public, validation, crypto, email, rateLimit, audit
src/                          Public React site (components, data, lib) + src/admin/ owner dashboard
supabase/migrations/          0001_schema.sql, 0002_functions.sql, 0003_rls.sql, 0004_seed_catalog.sql
scripts/                      provision-admin.mjs, verify.mjs, server.mjs, record-demo.mjs
tests/                        Vitest suites (PGlite database/RLS/lifecycle + server helpers)
vercel.json                   SPA rewrite, function config, security and noindex headers
docs/                         SETUP.md, ADMIN_GUIDE.md, SECURITY.md, MAINTENANCE.md
```

## Deployment notes

- `vercel.json` builds with `npm run build` into `dist/`, rewrites non-API paths to `index.html`, sets `maxDuration: 15` on `api/[...path].js`, and adds security headers plus `noindex, nofollow, noarchive` / `no-store` on `/admin/*` and `/api/*`.
- Keep the current host if it can run the Node API and store server-side environment variables. The Vercel configuration is available for deployments on an eligible plan.
- `main` is production; dashboard work is on the `feature/admin-dashboard` branch. Never commit `.env.local` (`.gitignore` excludes `.env*.local`).
- Nothing is deployed or live-tested without credentials; the docs are setup instructions, not a record of a deployed environment.

## Documentation

- [Setup guide](docs/SETUP.md) — free Supabase + Vercel setup, migrations, owner provisioning, verification, troubleshooting
- [Owner guide](docs/ADMIN_GUIDE.md) — plain-language daily use of the dashboard
- [Security](docs/SECURITY.md) — threat model, auth/session design, RLS, rate limits, incident checklist
- [Maintenance](docs/MAINTENANCE.md) — free-tier limits, backups, key rotation, routine tasks
