#!/usr/bin/env node
/*
 * One-time owner provisioning for Schultz Storage.
 *
 * Creates the single owner record and prints a one-time setup link. The owner
 * then opens that link and chooses their own username and password in the
 * browser. No password is ever generated, printed, or stored by this script.
 *
 * Required env (put them in .env.local or export them in your shell):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OWNER_EMAIL, OWNER_USERNAME
 * Optional:
 *   OWNER_NAME (default "Owner"), APP_ORIGIN (default http://localhost:5173),
 *   SETUP_TTL_MINUTES (default 60)
 *
 * The service-role key stays on this machine. Never prefix it with VITE_.
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import { parseEnv } from 'node:util'
import { createClient } from '@supabase/supabase-js'

function loadLocalEnv() {
  for (const file of ['.env.local', '.env']) {
    try {
      const parsed = parseEnv(fs.readFileSync(file, 'utf8'))
      for (const [key, value] of Object.entries(parsed)) {
        if (process.env[key] === undefined) process.env[key] = value
      }
    } catch {
      // File missing is fine; environment variables may be exported instead.
    }
  }
}

function fail(message, hint) {
  console.error(`\n✗ ${message}`)
  if (hint) console.error(`  ${hint}`)
  process.exit(1)
}

loadLocalEnv()

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`Usage: npm run provision:admin

Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OWNER_EMAIL, OWNER_USERNAME
     OWNER_NAME (optional), APP_ORIGIN (optional), SETUP_TTL_MINUTES (optional, default 60)

Re-running before setup is finished safely reissues the link (the newest link wins).
After the owner finishes setup, this script refuses to run: the account is locked to one owner.`)
  process.exit(0)
}

const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '')
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
const email = (process.env.OWNER_EMAIL || '').trim().toLowerCase()
const username = (process.env.OWNER_USERNAME || '').trim().toLowerCase()
const name = (process.env.OWNER_NAME || 'Owner').trim() || 'Owner'
const origin = (process.env.APP_ORIGIN || 'http://localhost:5173').trim().replace(/\/+$/, '')
const ttlRaw = Number(process.env.SETUP_TTL_MINUTES || 60)
const ttl = Number.isFinite(ttlRaw) && ttlRaw >= 5 && ttlRaw <= 1440 ? Math.floor(ttlRaw) : 60

if (!url) fail('SUPABASE_URL is missing.', 'Copy it from Supabase → Project Settings → API.')
if (!serviceKey) fail('SUPABASE_SERVICE_ROLE_KEY is missing.', 'Copy the service_role key from Supabase → Project Settings → API into .env.local (never commit it).')
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('OWNER_EMAIL is missing or not a valid email address.', 'Example: OWNER_EMAIL=owner@example.com npm run provision:admin')
if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) fail('OWNER_USERNAME must be 3–32 characters: lowercase letters, numbers, dots, dashes or underscores.', 'Example: OWNER_USERNAME=schultzowner')
if (!/^https?:\/\//.test(origin)) fail('APP_ORIGIN must start with http:// or https://.', 'Example: APP_ORIGIN=https://your-site.vercel.app')

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})

const token = crypto.randomBytes(32).toString('base64url')
const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
const expiresAt = new Date(Date.now() + ttl * 60_000).toISOString()

console.log('Provisioning the Schultz Storage owner account…')

const { data, error } = await supabase.rpc('admin_provision_owner', {
  p_email: email,
  p_username: username,
  p_token_hash: tokenHash,
  p_expires_at: expiresAt,
  p_display_name: name,
})

if (error) {
  const message = String(error.message || '')
  if (message.includes('function') && /not found|does not exist/i.test(message)) {
    fail('The database is not set up yet.', 'Run supabase/migrations/0001…0004 in the Supabase SQL Editor first (see docs/SETUP.md).')
  }
  if (message.includes('owner_already_provisioned')) {
    fail('The owner account is already set up.', 'Sign in at /admin/login. If you lost access, use /admin/forgot-password.')
  }
  if (message.includes('invalid_username')) fail('Supabase rejected that username.', 'Use 3–32 lowercase letters, numbers, dots, dashes or underscores.')
  if (message.includes('invalid_email')) fail('Supabase rejected that email address.', 'Check OWNER_EMAIL and try again.')
  if (/fetch failed|ENOTFOUND|invalid api key|JWT/i.test(message)) {
    fail(`Could not reach Supabase: ${message}`, 'Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, and that the project is not paused.')
  }
  fail(`Provisioning failed: ${message}`)
}

const link = `${origin}/admin/setup?token=${token}`
const when = new Date(expiresAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
const reissued = data?.reissued ? ' (replaced the previous pending setup link)' : ''

console.log(`\n✓ Owner record ready for @${username}${reissued}`)
console.log(`   Owner email: ${data?.email || email}`)
console.log(`   Setup link expires: ${when}\n`)
console.log('Open this one-time link in your browser to choose your own password and set up 2FA:\n')
console.log(`   ${link}\n`)
console.log('Notes:')
console.log('  • The link is shown only once. It is stored hashed in the database and expires after one use or the time above.')
console.log('  • If you lose it before finishing setup, run this script again to issue a new one.')
console.log('  • Forgot password later? Use the “Forgot password” link on /admin/login (configure RESEND_API_KEY to receive the email).')
