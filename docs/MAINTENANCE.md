# Maintenance (free tiers)

Routine care for the Schultz Storage dashboard on **Supabase Free** with optional **Resend Free**. See [docs/SETUP.md](docs/SETUP.md) for initial setup and [docs/SECURITY.md](docs/SECURITY.md) for the security model and incident response.

## Routine schedule

### Daily (or whenever you work with reservations)

- Open the **Dashboard** and check the notification bell: new reservations, waitlist entries, low-availability alerts, upcoming move-ins, payments, and expired holds.
- Review **Reservations → Pending** and confirm or cancel requests; convert move-ins to rentals and record verified payments in **Customers**.
- Confirm the public website shows accurate availability and pricing.

### Weekly

- Run `GET https://<your-origin>/api/health` and check `configured: true`. A healthy response also means the project is receiving traffic (helps keep a free Supabase project active).
- Export **Storage Units** and **Reservations** CSVs from the dashboard and store them safely (see Backups below).
- Check **Analytics** (30 days) for unexpected drops in website events or a spike in failed/duplicate requests.
- Check Supabase Dashboard → **Database → Publications** still includes `public.public_availability` and Auth signups remain disabled.
- Skim `public.audit_logs` (or Dashboard recent activity) for actions you do not recognize.

### Monthly

- Review free-tier usage: Supabase database size (~500 MB cap), monthly active users (50k cap), Realtime usage, Vercel Hobby bandwidth/build usage, and Resend email quota.
- Run `npm outdated` / `npm audit` locally, update dependencies deliberately, then `npm run build` and `npm run verify`.
- Confirm **Two-step verification** is on in **Settings → Account security** unless you intentionally turned it off, that recovery codes still exist and are accessible (`Settings` shows recovery codes remaining), and that your owner email and authenticator device are current.
- Review Settings: hold days, low-availability threshold, public pricing/waitlist toggles, announcement start/end dates, default prices per type, and notification preferences.

---

## Backups and exports on Supabase Free

**Supabase Free has no managed daily backups or point-in-time recovery** (those are paid features). You are responsible for your own exports:

1. **CSV exports from the dashboard** — **Storage Units → Export CSV** and **Reservations → Export CSV** download the most visible data with an authenticated session and `Cache-Control: no-store`. Save dated copies in a secure location; the reservations export contains customer names, emails, and phone numbers, so treat it as sensitive PII.
2. **Manual `pg_dump`** — use the Supabase connection string (PostgreSQL URI from **Project Settings → Database**) with `pg_dump` from your machine for a full logical backup of the schema and data. Store the dump encrypted, and never commit it or paste connection strings into chat.
3. **Restore reality** — to restore a dump, create a fresh free Supabase project, apply migrations `0001`–`0004` in order, restore the dump, then update `SUPABASE_URL` and keys in Vercel and redeploy. Verify `public_availability` and RLS/grants after a restore.

Because there is no automatic backup, do the weekly CSV export even if you also take occasional `pg_dump` snapshots.

## Keeping the project awake (pause-after-inactivity warning)

Supabase **pauses free projects after roughly one week of inactivity**. When paused, the API returns errors (typically 5xx) until the project is resumed in the Supabase Dashboard, and the public site/owner dashboard stop working.

- Keep real traffic or at least the weekly `GET /api/health` check hitting the project.
- If paused, open the Supabase Dashboard and click **Restore / Resume**, then verify `/api/health` and the dashboard sign-in. If a project cannot be restored, be ready to recreate a free project and restore from your CSV / `pg_dump` backup.

## Applying migration updates

Migrations live in `supabase/migrations/0001_schema.sql` through `0004_seed_catalog.sql`. When updating the app:

1. Read the migration diff first; apply files **in filename order** via Supabase SQL Editor or `supabase db push`.
2. Most statements are idempotent (`create table if not exists`, `create or replace function`, `drop trigger if exists`), but review any error rather than skipping a file.
3. After any change to tables or functions, confirm `0003_rls.sql` still covers new objects: RLS enabled on every `public` table, no anon/authenticated policies on private tables, RPCs revoked from `PUBLIC`/`anon`/`authenticated`, granted only to `service_role`, and only `public.public_availability` in the Realtime publication.
4. `0004_seed_catalog.sql` only seeds the 4 existing categories and 8 display unit types with no units or prices; re-running it does not invent inventory (`on conflict (id) do nothing`), but it does call `refresh_public_availability()`.

## Expiring holds and alerts

Maintenance is handled **lazily** by the API on normal usage — no paid cron job is required:

- `admin_expire_holds()` runs on **Dashboard**, **Reservations**, and **Analytics** loads. It finds confirmed reservations whose `hold_expires_at` is past (skipping any with an active rental, using `for update skip locked`), marks them canceled with reason `Hold expired`, releases the reserved unit back to `available`, and adds a notification plus audit entry.
- `admin_generate_alerts()` runs on **Dashboard** loads and after unit create/update/status/import. It creates **low availability** alerts for types at or below the configured threshold and **upcoming move-in** reminders for confirmed reservations due within 3 days, at most once per item per 24 hours (subject to the notification preference toggles in Settings).
- These RPCs are best-effort (`safeRpc` logs failures without blocking page loads), so check the notifications bell and Vercel function logs if alerts seem stale.
- **Optional cron**: Vercel Hobby permits scheduled jobs **at most once per day**. As written, `server/router.js` does **not** expose an unauthenticated cron endpoint; if you add one, protect it with a server-only secret and have it call `admin_expire_holds()` and `admin_generate_alerts()` via the service role.

## Rotating secrets and keys

### `ADMIN_SESSION_SECRET`

Understanding what depends on it (from `server/auth.js` and `server/crypto.js`):

| Uses `ADMIN_SESSION_SECRET` | Effect of rotating |
| --- | --- |
| AES-256-GCM encryption of `schultz_admin_pending` (15-minute pending-login cookie) | Any in-flight sign-in/MFA/setup attempt fails with "Your sign-in timed out" and must be restarted |
| AES-256-GCM encryption of `schultz_admin_mfa_setup` (10-minute cookie for turning on two-step verification from Settings) | Any in-flight "turn on two-step verification" attempt fails with "Authenticator setup timed out. Start again." and must be restarted from Settings |
| HMAC-SHA256 of the 10 recovery codes (`recovery:<code>`) | **All existing recovery codes stop working**; with two-step verification on, regenerate them in **Settings → Account security** after deploying the new secret and save the new set |
| HMAC of client IP for rate-limit buckets and `admin_sessions.ip_hash` | Old rate-limit buckets stop matching; they expire on their own (15 min, or 30 min for public reservations) |
| Daily salted analytics visitor hash (`analytics:<day>:<ip>:<user-agent>`) | Unique-visitor counts cannot be correlated across the rotation day; historical rows are unchanged |

**Does not depend on `ADMIN_SESSION_SECRET`**: admin session tokens are random 32-byte values whose SHA-256 hashes are stored in `public.admin_sessions`; `admin_get_session` looks up `sha256(cookie)` directly. Therefore **rotating the secret does not sign out existing admin sessions**. If the secret was exposed, also use **Settings → Sign out all devices** (or revoke sessions in SQL). Supabase Auth passwords and TOTP factors are unaffected.

Procedure: generate a new value with `openssl rand -base64 48` → update `ADMIN_SESSION_SECRET` in Vercel (and local `.env.local`) → **redeploy** → sign in (password + authenticator while two-step verification is on) → regenerate recovery codes and store them safely → revoke sessions if rotation was security-driven.

### Supabase keys

- **Service-role key**: rotate in Supabase Dashboard → **Project Settings → API** (or API Keys), update `SUPABASE_SERVICE_ROLE_KEY` in Vercel and local `.env.local`, and redeploy. Never put it in a `VITE_` variable. Existing admin sessions remain in the database until revoked; if the key leaked, revoke all sessions and follow the [incident checklist](docs/SECURITY.md#incident-checklist).
- **Anon / publishable key**: if rotated, update `SUPABASE_ANON_KEY` (or whichever accepted alias you use) in Vercel and redeploy; the browser uses it for Supabase Auth sign-in and the `public_availability` Realtime subscription.

## Deploy and environment troubleshooting

| Problem | What to check |
| --- | --- |
| Env var changed but app behaves like before | Vercel requires a **Redeploy** after changing environment variables; verify the value is set for the right environment (Production vs Preview). |
| `403 bad_origin` after switching domains | `APP_ORIGIN` must exactly match the deployed origin (scheme + host); update it in Vercel and redeploy. |
| Admin cookies not `Secure` / sign-in loop behind proxy | `isSecure` checks `x-forwarded-proto: https` or an `https://` `APP_ORIGIN`; set `APP_ORIGIN` to the HTTPS origin. |
| Password reset link lands on the wrong host | Set Supabase **Site URL** and **Redirect URLs** and `APP_ORIGIN` to the same deployed origin; without `RESEND_API_KEY` no reset email is sent at all. |
| Realtime stopped updating | Confirm `public.public_availability` is still in `supabase_realtime` publication and anon `SELECT` policy exists; 60-second polling remains as fallback. |
| Free project paused / API 5xx | Resume in Supabase Dashboard, check `/api/health`, then verify data from your latest export. |

## Dependency updates and verification

```bash
npm audit
npm outdated
# after bumping versions:
npm install
npm run build
npm run verify
```

Run `npm test` (Vitest with in-memory PGlite: migrations, RLS, reservations, holds, provisioning, sessions, rate limits, server helpers) as well. `npm run verify` is a Playwright end-to-end check of the production build and expects `npm run build` to have been run first.

## Owner offboarding / credential changes

This system provisions **one owner**. There is no staff role or second admin account.

- **Password change or suspected compromise**: in **Settings → Account security**, change password and/or **Sign out all devices**, then regenerate recovery codes. If two-step verification was turned off, turn it back on and enroll a fresh authenticator. Both password change and sign-out-all revoke `admin_sessions` rows.
- **Transferring ownership**: revoke all sessions, remove or mark used any unused rows in `public.enrollment_tokens`, change the Supabase Auth password, and update the owner email in **both** Supabase Auth and `public.admin_users.email` (the server matches `admin_users.email` to the Supabase Auth user; there is no in-app email-change screen). Verify login with password + authenticator and enroll a new TOTP factor on the new owner's device.
- **Removing abandoned setup links**: inspect `public.enrollment_tokens` for `used_at is null and expires_at < now()`; unused expired tokens cannot be consumed because `admin_consume_enrollment_token` requires `used_at is null and expires_at > now()`.

## Kept-live checklist

- [ ] Free Supabase project active (at least weekly traffic or `/api/health` ping)
- [ ] `GET /api/health` → `configured: true`
- [ ] Weekly CSV exports stored securely
- [ ] Periodic `pg_dump` backup stored encrypted (no automatic free backups)
- [ ] Owner password, authenticator, and recovery codes known to the owner only
- [ ] `APP_ORIGIN`, Supabase Site URL / Redirect URLs, and Vercel env vars in sync
- [ ] Realtime publication contains only `public.public_availability`
- [ ] Free-tier usage within limits; no paid upgrades required
