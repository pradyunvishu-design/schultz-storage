# Setup guide (free tiers)

This guide connects the Schultz Storage public website and owner dashboard to a **free** Supabase project. For production, use hosting that supports the Node API, server-only environment variables, and commercial use.

## Overview

1. Create a free Supabase project.
2. Apply the four SQL migrations **in order**.
3. Configure Supabase Auth and Realtime.
4. Set environment variables locally and on the host.
5. Provision the single owner account and complete TOTP setup.
6. Deploy on the existing host if it supports the required configuration, then run the verification checklist.

> The site only goes live once the code is deployed **with all required environment variables configured**. Without them, the public site shows its static content and `/admin` shows a "Connect the admin backend" screen; no admin data is mocked.

---

## 1. Create a free Supabase project

1. Sign in to [supabase.com](https://supabase.com) and create a new project on the **Free** plan (choose any region close to Texas, e.g. US East, and set a strong database password you store in a password manager).
2. From **Project Settings → API**, collect:
   - **Project URL** → `SUPABASE_URL`
   - **anon / publishable key** → `SUPABASE_ANON_KEY` (this key is public and safe when RLS is enabled)
   - **service_role key** → `SUPABASE_SERVICE_ROLE_KEY` (**server-only; never expose to the browser, never prefix with `VITE_`**)
3. Do not put any of these in `src/` or in a `VITE_` variable.

---

## 2. Apply migrations in order

Use **Supabase Dashboard → SQL Editor** (paste and run each file in order) or the Supabase CLI (`supabase db push`). Run them in this exact sequence:

| File | What it creates |
| --- | --- |
| `supabase/migrations/0001_schema.sql` | All tables, constraints, indexes, `updated_at` triggers, and the default `business_settings` row (no inventory or prices) |
| `supabase/migrations/0002_functions.sql` | `SECURITY DEFINER` RPCs: public availability projection, idempotent `submit_reservation`, transactional approve/assign/cancel/convert/end/expire, alerts, rate limits, owner provisioning, session and recovery-code helpers; triggers that refresh `public_availability` |
| `supabase/migrations/0003_rls.sql` | RLS on every table; only `public.public_availability` is anon `SELECT`; all other tables and all RPCs revoked from `PUBLIC`/`anon`/`authenticated` and granted only to `service_role`; guarded Realtime publication entry |
| `supabase/migrations/0004_seed_catalog.sql` | Only the 4 existing categories and 8 existing display unit types, then calls `refresh_public_availability()`. **Zero physical units, zero quantities, zero prices** — enter real inventory in Storage Units. |

If a migration fails, fix the error before running the next one. Re-running these files is largely idempotent (`create table if not exists`, `create or replace function`, `drop trigger if exists`), but review errors rather than skipping a file.

---

## 3. Supabase Auth and Realtime settings

### Auth

In **Authentication → Providers → Email**:
- Keep the **Email** provider enabled.
- **Disable public signups** (**Authentication → Settings → Allow new users to sign up = off**). There is no public signup in the app; the server creates the single owner via the service role.

In **Authentication → URL Configuration**:
- **Site URL**: your app origin, e.g. `https://schultzstorage.com` (or your Vercel preview URL during setup).
- **Redirect URLs**: add both the app origin and `https://<your-origin>/admin/reset-password` (plus local `http://localhost:5173/admin/reset-password` for development). The server generates recovery links pointing to `${APP_ORIGIN}/admin/reset-password` (or the request origin if `APP_ORIGIN` is unset) with a `token_hash` query parameter.

Supabase Auth stores owner credentials under the owner's **email** with password auth; usernames live in `public.admin_usernames` and are mapped to that email by the server using the service role. TOTP MFA is enrolled through Supabase Auth MFA.

### Realtime

In **Database → Publications**, confirm `supabase_realtime` includes `public.public_availability`. Migration `0003_rls.sql` adds it with a guard (`if exists (select 1 from pg_publication where pubname = 'supabase_realtime')`) and sets `replica identity full`. That table is a PII-free availability projection; no customer, reservation, payment, or admin table is published. The public website also polls catalog data every 60 seconds as a fallback.

---

## 4. Environment variables

`server/config.js` reads the exact names below. `.env.example` is the copy-paste template for local development and Vercel.

| Variable | Required | Where | Purpose |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Yes (or `VITE_SUPABASE_URL` fallback) | Server + public Realtime | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes** | **Server only** | Bypasses RLS to run server-authorized operations. **Never prefix with `VITE_`, never expose to the browser.** |
| `SUPABASE_ANON_KEY` | Yes (or `SUPABASE_PUBLISHABLE_KEY` / `VITE_SUPABASE_ANON_KEY`) | Server + browser | Public key for Supabase Auth sign-in and Realtime subscription; safe with RLS |
| `ADMIN_SESSION_SECRET` | **Yes** (≥ 32 chars) | Server only | Encrypts the 15-minute pending-login cookie; HMACs recovery codes, IP hashes and daily analytics visitor hashes |
| `APP_ORIGIN` | Recommended (required for reliable HTTPS cookies & reset links) | Server | Canonical origin, e.g. `https://schultzstorage.com`. An `https://` value also ensures `Secure` cookies behind proxies. |
| `RESEND_API_KEY` | Optional | Server only | Sends branded password-reset emails via Resend free tier |
| `RESEND_FROM` | Optional | Server only | From address for Resend; defaults to `Schultz Storage <onboarding@resend.dev>` (verify the sending address/domain in Resend) |
| `OWNER_EMAIL` | Provisioning only | Local machine | Owner's email for the Supabase Auth account (used by `npm run provision:admin`; not needed by the deployed site) |
| `OWNER_USERNAME` | Provisioning only | Local machine | Initial owner username, 3–32 lowercase letters/numbers/dots/dashes/underscores (the owner can change it on the setup page) |
| `OWNER_NAME` | Optional | Local machine | Display name shown in the dashboard; defaults to `Owner` |
| `SETUP_TTL_MINUTES` | Optional | Local machine | Minutes the one-time setup link stays valid; default `60` (5–1440) |

`VITE_LEAD_ENDPOINT` is retired. Public forms submit to `POST /api/public/reservations` and fall back to a pre-written email only when the backend is not configured; leaving the old variable in an existing file is harmless but it is no longer read.

`configured` becomes true only when `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` and an `ADMIN_SESSION_SECRET` of at least 32 characters are all present.

### Generate `ADMIN_SESSION_SECRET`

```bash
openssl rand -base64 48
```

Store the output in your password manager, then set it as `ADMIN_SESSION_SECRET` locally (in `.env.local`, which is gitignored) and in Vercel Project Settings. Do **not** commit `.env.local`; the old Firebase values in any existing `.env.local` are ignored and retired, and no credentials need to be shared with anyone.

### Local `.env.local`

```dotenv
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
SUPABASE_ANON_KEY=<anon-key>
ADMIN_SESSION_SECRET=<generated-secret>
APP_ORIGIN=http://localhost:5173
# Optional:
# RESEND_API_KEY=<resend-key>
# RESEND_FROM=Schultz Storage <sender@your-domain>
# Used only by `npm run provision:admin` on this machine:
# OWNER_EMAIL=owner@example.com
# OWNER_USERNAME=schultzowner
# OWNER_NAME=Owner
# SETUP_TTL_MINUTES=60
```

With `APP_ORIGIN=http://localhost:5173`, local HTTP cookies omit the `Secure` flag so sign-in works on `localhost`. On HTTPS (or with an `https://` `APP_ORIGIN`), cookies are always `Secure`.

---

## 5. Provision the owner account

Run the provisioning command from your machine (it reads `.env.local` or exported variables):

```bash
OWNER_EMAIL=owner@example.com OWNER_USERNAME=schultzowner npm run provision:admin
```

It uses `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to call `admin_provision_owner` and prints a **one-time** setup link of the form:

```text
<APP_ORIGIN>/admin/setup?token=<secret>
```

- **Treat that link as a secret.** Anyone with it can claim the owner account before you use it. Do not paste it into chat, issues, or screenshots.
- Only **one** owner can be provisioned. Re-running the script **before setup is finished** safely replaces the pending link, email and username (the newest link wins; older links stop working). Once setup has completed and the Supabase Auth user is linked, the RPC rejects any further attempt with `owner_already_provisioned`.
- The token's SHA-256 hash is stored in `public.enrollment_tokens` with an expiry (default 60 minutes); the raw token is never stored in the database. The script generates it locally and never prints or stores the service-role key.
- The script never creates or sees the owner's password — you choose it yourself on the setup page.

Then:

1. Open the setup link in your browser.
2. Choose your **username** (3–32 lowercase letters, numbers, dots, dashes, underscores) and a **password** (12–128 characters, at least 3 of lowercase/uppercase/numbers/symbols). The setup link is consumed and the Supabase Auth user is created and linked.
3. Scan the QR code (or enter the setup key) in an authenticator app such as Google Authenticator, 1Password, or Authy, and enter the 6-digit code.
4. **Save the 10 one-time recovery codes** in a password manager or printed in a safe place. They are shown only once. Using one removes your current authenticator and requires enrolling a new one.
5. Sign in at `/admin/login` with your username, password, and authenticator code.

Two-step verification is on after setup. It can be turned off (password-only sign-in, authenticator and recovery codes removed) or back on (confirm password, scan a new QR code, save 10 new recovery codes) any time via the **Two-step verification** switch in **Settings → Account security**; see [docs/ADMIN_GUIDE.md](ADMIN_GUIDE.md#turning-two-step-verification-on-or-off).

---

## 6. Email for password resets (optional)

`server/email.js` sends the password-reset email **only through Resend** (`RESEND_API_KEY`). If `RESEND_API_KEY` is not set:

- `/admin/forgot-password` still returns the same generic message: *"If that email belongs to the owner account, a reset link is on its way."*
- **No email is actually delivered**, and the API logs `[email] password reset email was not sent: not_configured`.

To make password self-service work:

1. Create a free [Resend](https://resend.com) account, verify the sending domain or use a verified address, and generate an API key.
2. Set `RESEND_API_KEY` (and optionally `RESEND_FROM`) in your server environment. Watch Resend's free quota and current terms.
3. Make sure the Supabase Auth redirect URL and `APP_ORIGIN` match your deployed origin so the reset link `${origin}/admin/reset-password?token_hash=...` lands on the right site.

Supabase's built-in Auth email / custom SMTP settings govern Supabase's own emails, but they do **not** deliver this app's reset link — that path uses Resend. Supabase Free Auth built-in email has low rate limits and is not intended for production volume.

Resetting the password updates the Supabase Auth password, **revokes all admin sessions**, and does **not** bypass TOTP MFA at the next sign-in while two-step verification is on.

---

## 7. Configure hosting

On the current host, route same-origin `/api/*` requests to the Node handler in `server/app.js`. Serve the Vite output from `dist/` and route frontend paths such as `/admin/login` to `index.html`. Set the server environment variables from section 4 and serve the site over HTTPS.

The repo includes Vercel configuration for teams with an eligible plan. Vercel Hobby is for non-commercial use, so the Schultz Storage business site needs a different hosting arrangement if the budget is zero.

1. Push the `feature/admin-dashboard` branch to your Git provider (or import the repository into Vercel). `main` is production; deploy the dashboard branch to a preview or promote when ready.
2. In Vercel, import the project. `vercel.json` already sets `framework: vite`, `buildCommand: npm run build`, `outputDirectory: dist`, `maxDuration: 15` for `api/[...path].js`, the SPA rewrite, and security/noindex headers.
3. Under **Project Settings → Environment Variables**, add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `ADMIN_SESSION_SECRET`, `APP_ORIGIN` (your production HTTPS origin), and optionally `RESEND_API_KEY` / `RESEND_FROM`. Add them for Production and Preview as appropriate.
4. Deploy (or **Redeploy** after changing environment variables).
5. Update Supabase **Site URL** and **Redirect URLs** to the deployed origin, and run provisioning against the deployed origin (`APP_ORIGIN` set to the deployed URL) so the one-time setup link points to the live site.

---

## 8. Local development

```bash
npm install
npm run dev          # Vite + local /api/* middleware (server/app.js)
npm test             # Vitest: PGlite migrations/RLS/lifecycle tests + server helper tests (no Supabase needed)
npm run build
npm run preview      # preview dist/ with the same local /api/* middleware
npm run verify       # Playwright end-to-end check (run build first)
```

`vite.config.js` attaches `server/app.js` to both dev and preview servers, so `/api/*` locally behaves like the Vercel function. `npm test` uses an in-memory Postgres (PGlite) to apply the real migrations and exercise RLS, catalog derivation, reservations, double-booking protection, holds, provisioning, sessions and rate limits — no live Supabase project is required for the automated tests.

---

## 9. Verification checklist

- [ ] `GET /api/health` returns `"configured": true`, `"supabaseConfigured": true`, `"sessionSecretValid": true`.
- [ ] Public homepage loads; with zero units entered, availability shows "Call for pricing" / call status, never invented inventory.
- [ ] `GET /api/public/catalog` returns `source: "supabase"` plus the 4 categories and 8 display unit types (and `realtime` connection info).
- [ ] Enter one real unit in **Storage Units → Add unit**; public availability for that unit type updates (and Realtime or the 60-second fallback reflects it).
- [ ] Submit a test reservation from the public site; confirm it appears in **Reservations** with a reference starting `R-`, and the notification bell shows an unread alert.
- [ ] `/admin/login`: username + password → authenticator code → Dashboard loads.
- [ ] **Settings → Account security**: turning **Two-step verification** off removes the authenticator/recovery codes and username + password alone reaches the Dashboard; turning it back on asks for the current password, a QR scan, a 6-digit code, and displays 10 new recovery codes.
- [ ] Session ends after 30 minutes idle or 8 hours absolute; sign-in required again.
- [ ] `/admin/forgot-password` returns the generic message; if `RESEND_API_KEY` is configured, the email arrives and `/admin/reset-password?token_hash=...` works and revokes existing sessions.
- [ ] CSV export downloads from Storage Units and Reservations; CSV import accepts a well-formed file and rejects duplicate unit numbers.
- [ ] `npm test`, `npm run build` and `npm run verify` pass.

---

## 10. Troubleshooting

| Symptom | Check |
| --- | --- |
| `/admin` says "Connect the admin backend" or "Admin server is not reachable" | All four required env vars set (including `ADMIN_SESSION_SECRET` ≥ 32 chars)? Vercel redeployed after env changes? `GET /api/health`? |
| "This setup link is invalid, used, or expired" | The token is single-use and time-limited. If setup was never finished, simply re-run `npm run provision:admin` to safely replace the pending link/email/username and use the newest link. If setup already completed, the command returns `owner_already_provisioned` — sign in at `/admin/login` or use Forgot password instead. |
| "That username or password is not correct" | Username is lowercase 3–32 chars; password is the one chosen at `/admin/setup`, not a Supabase dashboard password. Repeated failures trigger a 15-minute lock (5 per user / 25 per IP). |
| Authenticator code rejected | Check phone clock (TOTP needs accurate time), use the current 6-digit code, and wait for the next code before retrying (8 per user / 20 per IP per 15 minutes). If locked, wait for `Retry-After`. |
| Lost authenticator app | On the MFA step choose **Use a recovery code**, enter one of your saved 10 codes, then enroll a new authenticator and save the new codes. Using a recovery code intentionally removes the old factor and keeps two-step verification on. |
| Want password-only sign-in | In **Settings → Account security**, switch **Two-step verification** off and confirm. The authenticator factors and all recovery codes are removed; turning it back on later enrolls a fresh authenticator and issues 10 new codes. |
| Password reset email never arrives | Without `RESEND_API_KEY` no email is sent (the form still shows the generic message). Check Vercel function logs for `[email] password reset email was not sent`, verify the Resend API key and `RESEND_FROM` sender, and confirm the redirect URL matches your origin. |
| Public availability/Realtime not updating | Confirm `public.public_availability` is in `supabase_realtime` publication and that the anon `SELECT` policy from `0003_rls.sql` exists. The site also polls every 60 seconds, so slow updates usually mean a missing env var or API error. |
| "Request origin is not allowed" (403) | State-changing requests are same-origin checked against `Host` and `APP_ORIGIN`. Set `APP_ORIGIN` to the exact deployed origin and access the site through that origin. |
| No prices or "Call for pricing" everywhere | Expected for a fresh install: `0004_seed_catalog.sql` seeds no inventory or prices. Add real units and default prices in the dashboard. |
