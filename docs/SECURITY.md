# Security: threat model and controls

This document maps the security design of the Schultz Storage admin dashboard to the threats it addresses and states its limits. The implementation supports Supabase Free and optional Resend Free. Production hosting must support the Node API and commercial use.

## Threat model

| Threat | Controls |
| --- | --- |
| Stolen or guessed owner password | Strong password policy, generic errors, DB-backed rate limits, TOTP MFA required before any admin session is issued while two-step verification is on (the default after setup), short-lived encrypted pending-login cookie |
| Stolen session cookie / XSS | `HttpOnly`, `SameSite=Strict`, `Secure` (HTTPS) cookie; no auth tokens in browser JavaScript; same-origin checks; security headers |
| CSRF on state-changing requests | `Origin` validated against `Host` / `APP_ORIGIN` on POST/PUT/PATCH/DELETE; `SameSite=Strict` cookies |
| Lost authenticator or recovery codes | 10 single-use HMAC-hashed recovery codes; using one removes the old TOTP factor, keeps two-step verification on, and forces re-enrollment; in Settings you can regenerate codes, turn two-step verification off/on, or sign out all devices |
| Direct database access via leaked anon key | RLS on every table; no anon/authenticated policies on private tables; only `public.public_availability` is anon `SELECT`; all RPCs revoked from `PUBLIC`/`anon`/`authenticated` and granted only to `service_role` |
| Service-role key exposure | Read only by server code from `SUPABASE_SERVICE_ROLE_KEY`; never `VITE_`-prefixed; never sent to the browser |
| Double-booking / race conditions | Partial unique indexes plus `SELECT ... FOR UPDATE` row locks and transactional `SECURITY DEFINER` RPCs |
| Duplicate public submissions | UUID `idempotencyKey` unique on `reservations`, advisory locks for customer matching, replay of existing reservation |
| CSV injection on export | Formula-leading cells prefixed with `'` |
| Visitor tracking / PII leakage | First-party cookieless analytics, daily salted visitor hash, no raw IP stored, GPC/DNT honored, PII-free public availability projection |
| Abusive auth or public form traffic | Atomic DB-backed rate-limit buckets with lockouts and `Retry-After` |

---

## Authentication and sessions

- **Username + password, no public signup.** Usernames live in `public.admin_usernames` (lowercase, 3–32 chars: `^[a-z0-9][a-z0-9._-]{2,31}$`). Supabase Auth has no usernames; credentials are stored under the owner's email in Supabase Auth. The server maps username → `admin_users.email` with the service role and calls `signInWithPassword` with the anon client. Only one owner can be provisioned (`admin_provision_owner` raises `owner_already_provisioned`).
- **Generic errors and comparable work.** Unknown or inactive usernames still perform a dummy Supabase Auth password check and return the same `invalid_credentials` message as a wrong password. Password-reset requests always return the same generic message regardless of whether the email exists.
- **Two-step pending cookie.** When a second step is needed, correct credentials set `schultz_admin_pending`, an **AES-256-GCM encrypted** cookie that expires in **15 minutes** and contains the Supabase Auth access/refresh tokens needed for MFA. It is not an admin session.
- **Two-step verification toggle.** `admin_users.mfa_enrolled` is the on/off flag and verified TOTP factors in Supabase Auth are the second step. `secondFactorMode()` in `server/auth.js` decides each sign-in: a verified TOTP factor means `mfa_required`; the flag on with no verified factor means `mfa_setup_required` (password accepted, but enrollment must be finished before a session is issued); the flag off with no verified factor means `password_only`, and the password alone creates the admin session (`auth.login` audit; `auth.password_verified` metadata records `second_factor`). A verified factor always wins over the flag, so a leftover factor can never be bypassed.
- **TOTP MFA via Supabase Auth.** While two-step verification is on, every sign-in requires an authenticator code (`mfa.challengeAndVerify`) before an admin session is created. After MFA verify, the pending cookie is cleared.
- **Opaque admin session.** A random 32-byte token is generated; only its **SHA-256 hash** is stored in `public.admin_sessions`. The raw token is set in cookie `schultz_admin_session`.
- **Expiry and revocation.** **30-minute idle** + **8-hour absolute** expiry, enforced server-side in `admin_get_session` (which locks the session row and extends `idle_expires_at` on each authenticated admin request). Sessions are revoked on logout, password change, password reset, sign-out-all-devices, and can be revoked directly in the database.
- **Setup link.** `npm run provision:admin` (run locally with the service-role key) creates `admin_users` + `admin_usernames` + `enrollment_tokens` (only the SHA-256 token hash is stored, with an expiry, default 60 minutes) and prints a one-time `/admin/setup?token=...` link. Re-running before setup completes revokes the previous pending token and replaces the pending email/username; once `auth_user_id` is linked the RPC refuses with `owner_already_provisioned`. Setup consumes the token, creates the Supabase Auth user with the owner-chosen password, links `auth_user_id`, and proceeds to TOTP enrollment and recovery-code display. The script never generates, prints, or stores a password.

## Cookies and CSRF

`server/http.js` serializes all cookies with `HttpOnly; SameSite=Strict; Path=/`, adds `Secure` when the request is HTTPS (`x-forwarded-proto` contains `https`) or `APP_ORIGIN` starts with `https://`, and sets `Max-Age` (900s pending, 600s MFA setup, 28800s session; 0 on clear). The `schultz_admin_mfa_setup` cookie is **AES-256-GCM encrypted** with `ADMIN_SESSION_SECRET`, expires after **10 minutes**, and carries the ephemeral Supabase Auth session created when an already signed-in owner confirms their password to enroll a new authenticator. It is accepted only together with a valid admin session for the same account and factor, and is cleared on verify, cancel, disable, logout, and sign-out-all. Browser JavaScript never reads or writes auth tokens; `src/admin/api.js` uses `credentials: 'same-origin'` only.

`assertSameOrigin` runs on all POST/PUT/PATCH/DELETE requests to `/api/auth/*`, `/api/admin/*`, and `/api/public/*` when an `Origin` header is present: the origin's host must match `Host` or the host of `APP_ORIGIN`, otherwise `403 bad_origin`. Requests without an `Origin` header (server-to-server / non-browser clients) are allowed through and still require a valid session or public validation.

## MFA and recovery codes

- 10 single-use codes (`XXXXX-XXXXX`, unambiguous alphabet), stored as **HMAC-SHA256 hashes** keyed by `ADMIN_SESSION_SECRET`; plaintext codes are shown once at enrollment, regeneration, or when two-step verification is switched back on, and are never stored.
- Using a recovery code (`admin_consume_recovery_code`) consumes it **atomically**, deletes all verified TOTP factors for the Supabase Auth user, keeps `mfa_enrolled = true`, and switches the pending login into `setup` mode so the owner must enroll a new authenticator and receive 10 fresh codes. Because the flag stays on, abandoning that flow does not silently drop the account to password-only sign-in.
- **Turning two-step verification off** (`POST /api/auth/mfa/disable`, signed-in owner only) deletes every TOTP factor, clears all recovery codes (`admin_replace_recovery_codes` with an empty list), and only then sets `mfa_enrolled = false` — the flag flips last, so a partial failure leaves the account protected. It is the only path that produces the flag-off / no-factor state.
- **Turning two-step verification on from Settings** uses three authenticated endpoints: `POST /api/auth/mfa/setup` re-checks the current password with the anon client (`signInWithPassword`), works only when no verified factor exists, cleans unverified factors, enrolls a TOTP factor, and stores the result in the encrypted `schultz_admin_mfa_setup` cookie; `POST /api/auth/mfa/setup/verify` requires that cookie plus the matching factor and session, verifies the code with `challengeAndVerify`, sets `mfa_enrolled = true`, replaces recovery codes with 10 new ones, and clears the cookie; `POST /api/auth/mfa/setup/cancel` deletes unverified factors and clears the cookie.
- Abandoned unverified TOTP enrollments are cleaned up before starting a new enrollment or canceling setup. Toggling two-step verification does not revoke existing admin sessions; use **Sign out all devices** for that.

## Rate limiting

`auth_rate_limit_hit` / `auth_rate_limit_reset` in `0002_functions.sql` implement atomic, DB-backed buckets with lockouts; limits fail closed (HTTP 503) if the DB cannot be reached, and return HTTP 429 with `Retry-After` when exceeded.

| Action | Limit / window | Lockout | Key |
| --- | --- | --- | --- |
| `login_ip` | 25 / 15 min | 15 min | HMAC(IP) |
| `login_user` | 5 / 15 min | 15 min | SHA-256(username) (reset on success) |
| `mfa_enroll_ip` | 15 / 15 min | 15 min | HMAC(IP) |
| `mfa_ip` | 20 / 15 min | 15 min | HMAC(IP) |
| `mfa_user` | 8 / 15 min | 15 min | admin user ID (reset on success) |
| `mfa_setup_ip` | 12 / 15 min | 15 min | HMAC(IP) |
| `mfa_setup_user` | 6 / 15 min | 15 min | admin user ID |
| `mfa_setup_verify_ip` | 20 / 15 min | 15 min | HMAC(IP) |
| `mfa_setup_verify_user` | 8 / 15 min | 15 min | admin user ID (reset on success) |
| `mfa_disable_ip` | 12 / 15 min | 15 min | HMAC(IP) |
| `recovery_ip` / `recovery_user` | 12 / 5 attempts | 15 min | HMAC(IP) / admin user ID |
| `setup_ip` / `setup_token` | 10 / 5 | 15 min | HMAC(IP) / SHA-256(token) |
| `forgot_ip` / `forgot_email` | 10 / 3 | 15 min | HMAC(IP) / SHA-256(email) |
| `reset_ip` | 15 / 15 min | 15 min | HMAC(IP) |
| `change_password_ip` | 10 / 15 min | 15 min | HMAC(IP) |
| `public_reserve` | 10 / hour | 30 min | HMAC(IP) |

## RLS, grants, and service-role isolation

- `0003_rls.sql` enables RLS on **every** table in `public`. There are **no** `anon`/`authenticated` policies on private tables; the only public policy is `public read safe availability` (`SELECT` on `public.public_availability`).
- Table privileges: `revoke all on all tables/sequences in schema public from anon, authenticated`; `grant select on public.public_availability to anon, authenticated`; full grants to `service_role`.
- Function privileges: every `SECURITY DEFINER` function (with fixed `search_path = public, pg_temp`) has `execute` revoked from `PUBLIC`, `anon`, `authenticated` and granted only to `service_role`. The server calls them via the service-role client **after** validating the admin session (which required MFA at sign-in while two-step verification was on) and request inputs.
- Realtime publishes only `public.public_availability` (`replica identity full`, guarded publication add). No customer, reservation, payment, or admin table is published.
- `server/config.js` reads `SUPABASE_SERVICE_ROLE_KEY` from server environment only. `publicClientConfig` exposes only `url` and `anonKey` for Realtime; the public catalog response includes `realtime: { url, anonKey, table: 'public_availability' }`. An leaks of the anon key do not grant access to private data while migrations are applied.

## Public API surface

| Endpoint | Auth | Controls |
| --- | --- | --- |
| `GET /api/health` | None | Reports only `configured`, `supabaseConfigured`, `sessionSecretValid`, timestamp |
| `GET /api/public/catalog` | None | Reads PII-free `public_availability` + `business_settings`; returns `503` when unconfigured |
| `POST /api/public/reservations` | None | Zod validation, same-origin check, rate limit, `submit_reservation` RPC (server-side validation, idempotency, advisory lock); success only after DB commit |
| `POST /api/public/track` | None | Zod validation, same-origin check, GPC/DNT skip, salted hash only; always `202` |
| `/api/leads`, `/api/assistant`, `/api/admin`, `/api/inbox` | None | Retired: `410 endpoint_retired` |

All `/api/admin/*` endpoints call `requireAdmin` first and return `503 not_configured` or `401 session_expired` before touching data. State-changing methods call `assertSameOrigin`.

## Validation, double-booking, and idempotency

- **Zod** validates every request body in `server/validation.js` (string lengths, email/date/UUID formats, allowed status enums, money as positive/non-negative integer cents, bounded arrays and body size ≤ 1 MB). PostgreSQL adds `check` constraints, `not null`, foreign keys with `on delete restrict`, unique indexes, and partial unique indexes.
- **Double-booking prevention**: `reservations_one_confirmed_per_unit` (unique `assigned_unit_id` where `status = 'confirmed'`), `rentals_one_active_per_unit` (unique `unit_id` where `status = 'active'`), and `reservations_assigned_needs_confirmed` check constraint. RPCs lock reservation and unit rows with `for update` (in deterministic ID order when swapping units), re-check `archived_at`, `status = 'available'`, no active rental, and no other confirmed reservation before assigning or converting. `admin_expire_holds` uses `for update skip locked` so concurrent jobs cannot double-release.
- **Idempotency**: every public reservation carries a UUID `idempotencyKey` with a unique DB index; `submit_reservation` returns the existing reservation with `replayed: true` on retry, and `on conflict (idempotency_key) do nothing` closes the race. An advisory transaction lock on `hashtext('customer:' || email/phone)` serializes customer matching.
- **Money and dates**: money is stored as integer cents; timestamps are UTC.

## PII, CSV exports, and analytics privacy

- Customer names, emails, phones, payments, notes, audit logs, and sessions live in private RLS-protected tables. Only `public.public_availability` (counts, types, pricing, status) is publicly readable.
- CSV export (`units/export`, `reservations/export`) requires an authenticated admin session, includes customer contact fields in the reservations export, and sets `Cache-Control: no-store`. `csvCell` prefixes values starting with `=`, `+`, `-`, `@`, tab, or carriage return with `'` to prevent spreadsheet formula injection, and properly quotes/escapes commas, quotes, and newlines.
- `POST /api/public/track` accepts only `page_view` and `listing_view`. It drops query strings from paths, stores only `event`, `path`, `listing_id`, `referrer_host` (external hosts only), and `visitor_hash` = `HMAC-SHA256("analytics:<UTC day>:<IP>:<user-agent>", ADMIN_SESSION_SECRET)`. No raw IP or user-agent string is stored. Requests with `Sec-GPC: 1` or `DNT: 1` are ignored (`tracked: false`), and analytics is skipped entirely when unconfigured.

## Response headers

`vercel.json` sets on all responses: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`, `Strict-Transport-Security: max-age=63072000; includeSubDomains`. `/admin`, `/admin/*`, and `/api/*` add `X-Robots-Tag: noindex, nofollow, noarchive` and `Cache-Control: no-store`. The API handler (`server/app.js`, `sendJson`) further sets `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cache-Control: no-store`, and `nosniff`.

## Secrets handling

- Required secrets: `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_SESSION_SECRET`, optional `RESEND_API_KEY`. Generate `ADMIN_SESSION_SECRET` with `openssl rand -base64 48` (≥ 32 chars).
- Keep secrets in `.env.local` locally (gitignored by `.env*.local`) and in Vercel Project Settings for deployments. Rotate them per [docs/MAINTENANCE.md](docs/MAINTENANCE.md).
- Only `VITE_`-prefixed values are bundled into browser code, and **the service-role key must never carry a `VITE_` prefix** or appear in `src/`. The anon key is public and safe with RLS.
- The old `.env.local` Firebase config is ignored and retired; do not ask for, share, or commit secrets. Provisioning prints a secret one-time setup link — treat it like a password.

## Audit logging

`public.audit_logs` records admin authentication events (password verified, login, logout, setup, MFA enrollment, MFA enabled/disabled and enrollment started, recovery-code use/regeneration, password change/reset, sign-out-all), key business actions (unit/reservation/customer/payment/settings/pricing changes and CSV exports), and system events (public reservation submitted, expired holds). Each row has `actor_admin_id`/`actor_label`, `action`, `entity_type`, `entity_id`, `metadata`, and `created_at`. Recent activity appears on the Dashboard.

## Out of scope and free-tier caveats

- **Single owner only**: no staff roles, delegating, or user management UI.
- **No payment processing**: payments are owner-verified records; there is no card processor integration.
- **TOTP only**: no SMS or email OTP fallback; recovery codes are the offline backup. Two-step verification is on after setup; turning it off in **Settings → Account security** removes the authenticator and recovery codes and allows password-only sign-in, so treat that switch as a security downgrade.
- **Email delivery depends on optional Resend**: without `RESEND_API_KEY`, password-reset requests still return the generic response but no email is sent.
- **No managed backups on Supabase Free**: point-in-time recovery and daily backups are paid features; see [docs/MAINTENANCE.md](docs/MAINTENANCE.md).
- **Free-tier quotas and terms**: Supabase Free pauses inactive projects after ~1 week and has low built-in Auth email limits; Vercel Hobby is restricted to non-commercial use with function-duration/bandwidth/cron limits; Resend Free has sending quotas. No paid Vercel Pro / Supabase Pro is used.
- **Host-level protections** (DDoS mitigation, platform WAF) are provided by Vercel/Supabase, not by this codebase.

## Incident checklist

If you suspect unauthorized access or a leaked credential:

1. **Sign out all devices** in **Settings → Account security** (calls `admin_revoke_all_sessions`) or run in Supabase SQL Editor:
   ```sql
   update public.admin_sessions set revoked_at = now() where revoked_at is null;
   ```
2. **Change the owner password** (also revokes all sessions) and **regenerate recovery codes** in Settings. If two-step verification is off, turn it back on and enroll a fresh authenticator.
3. **Rotate `ADMIN_SESSION_SECRET`**: generates a new secret (`openssl rand -base64 48`), set it in Vercel, and redeploy. This invalidates pending-login cookies, recovery-code hashes, and the analytics visitor-hash salt, **but does NOT invalidate existing admin sessions** — do step 1 as well.
4. **If the service-role key leaked**, rotate it in Supabase Dashboard → Project Settings → API, update `SUPABASE_SERVICE_ROLE_KEY` in Vercel, and redeploy. A leaked service-role key bypasses RLS, so treat it as full database compromise and review `public.audit_logs` and Supabase logs.
5. **Inspect logs**: Vercel function logs (for `[api]` / `[auth]` errors and `[email]` warnings), Supabase **Authentication → Logs**, Postgres logs, and `public.audit_logs`, `public.admin_sessions`, `public.enrollment_tokens`, and Supabase Auth MFA factors for unknown devices or unverified factors.
6. **Check for leftover setup tokens**: `select id, admin_user_id, expires_at, used_at from public.enrollment_tokens;` — mark unused tokens used or delete them if they should no longer be valid.
7. **Restore normal operation**: confirm `GET /api/health` shows `configured: true`, sign in (password + authenticator while two-step verification is on), and save the new recovery codes in a password manager.
