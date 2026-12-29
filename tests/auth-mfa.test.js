import { Readable } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateRecoveryCodes, sha256 } from '../server/crypto.js'
import { HttpError } from '../server/http.js'

// The enable flow talks to Supabase Auth through createAuthedClient(); swap it for a fake
// so the handlers can be exercised without any network access.
const holder = vi.hoisted(() => ({ authed: null }))
vi.mock('../server/supabase.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, createAuthedClient: vi.fn(async () => holder.authed) }
})

const {
  MFA_SETUP_COOKIE,
  PENDING_COOKIE,
  SESSION_COOKIE,
  handleAuth,
  secondFactorMode,
} = await import('../server/auth.js')
const { mfaSetupPasswordSchema, parse } = await import('../server/validation.js')

const SECRET = 'x'.repeat(48)
const PASSWORD = 'Correct-Horse-Battery-9'
const SESSION_TOKEN = 'session-token-abc'

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    writableEnded: false,
    body: '',
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value
    },
    getHeader(key) {
      return this.headers[key.toLowerCase()]
    },
    end(body = '') {
      this.body += body
      this.writableEnded = true
      this.headersSent = true
    },
    json() {
      return JSON.parse(this.body)
    },
    cookies() {
      return this.headers['set-cookie'] || []
    },
  }
}

/** Minimal in-memory stand-in for the Supabase service client used by the auth handlers. */
function makeWorld({ mfaEnrolled = false, factors = [] } = {}) {
  const world = {
    admin: {
      id: 'admin-1',
      auth_user_id: 'auth-1',
      email: 'owner@example.com',
      display_name: 'Owner',
      is_active: true,
      mfa_enrolled: mfaEnrolled,
    },
    username: 'owner',
    factors: factors.map((f) => ({ factor_type: 'totp', ...f })),
    recoveryCodes: [],
    sessions: new Map(),
    audits: [],
    sessionSeq: 0,
  }
  world.authed = {
    auth: {
      mfa: {
        enroll: async () => {
          const factor = { id: 'factor-new', factor_type: 'totp', status: 'unverified' }
          world.factors.push(factor)
          return { data: { id: factor.id, totp: { qr_code: 'data:image/svg+xml;charset=utf-8,<svg/>', secret: 'JBSWY3DPEHPK3PXP' } }, error: null }
        },
        challengeAndVerify: async ({ factorId, code }) => {
          const factor = world.factors.find((f) => f.id === factorId)
          if (!factor || code !== '123456') return { data: null, error: { message: 'Invalid TOTP code' } }
          factor.status = 'verified'
          return { data: { access_token: 'at-2', user: { id: world.admin.auth_user_id } }, error: null }
        },
      },
    },
  }
  holder.authed = world.authed

  const pick = (table, filters) => {
    const where = Object.fromEntries(filters)
    if (table === 'admin_usernames') {
      if (where.username !== undefined && where.username !== world.username) return []
      if (where.admin_user_id !== undefined && where.admin_user_id !== world.admin.id) return []
      return [{ username: world.username, admin_user_id: world.admin.id, admin_users: { ...world.admin } }]
    }
    if (table === 'admin_users') {
      return where.id === world.admin.id ? [{ ...world.admin }] : []
    }
    if (table === 'admin_recovery_codes') {
      return world.recoveryCodes.filter((row) => {
        if (where.admin_user_id !== undefined && where.admin_user_id !== world.admin.id) return false
        if (where.used_at === null && row.used_at) return false
        return true
      })
    }
    return []
  }

  world.service = {
    rpc: async (fn, args) => {
      switch (fn) {
        case 'auth_rate_limit_hit':
          return { data: { allowed: true, retry_after: 0 }, error: null }
        case 'auth_rate_limit_reset':
        case 'auth_rate_limit_reset_placeholder':
          return { data: null, error: null }
        case 'admin_get_session': {
          const session = world.sessions.get(args.p_token_hash)
          if (!session) return { data: null, error: null }
          return {
            data: {
              session_id: session.id,
              admin_user_id: world.admin.id,
              auth_user_id: world.admin.auth_user_id,
              email: world.admin.email,
              username: world.username,
              display_name: world.admin.display_name,
              mfa_enrolled: world.admin.mfa_enrolled,
              expires_at: '2099-01-01T00:00:00.000Z',
              idle_expires_at: '2099-01-01T00:00:00.000Z',
              idle_minutes: 30,
            },
            error: null,
          }
        }
        case 'admin_create_session': {
          const id = `s-${++world.sessionSeq}`
          world.sessions.set(args.p_token_hash, { id })
          return { data: { session_id: id, expires_at: '2099-01-01T00:00:00.000Z', idle_expires_at: '2099-01-01T00:00:00.000Z' }, error: null }
        }
        case 'admin_set_mfa_enrolled':
          world.admin.mfa_enrolled = args.p_enrolled
          return { data: null, error: null }
        case 'admin_replace_recovery_codes':
          world.recoveryCodes = args.p_code_hashes.map((hash, index) => ({ id: `rc-${index}`, code_hash: hash, used_at: null }))
          return { data: null, error: null }
        case 'admin_consume_recovery_code': {
          const row = world.recoveryCodes.find((code) => code.code_hash === args.p_code_hash && !code.used_at)
          if (!row) return { data: false, error: null }
          row.used_at = '2026-01-01T00:00:00.000Z'
          return { data: true, error: null }
        }
        case 'admin_revoke_all_sessions':
          world.sessions.clear()
          return { data: 1, error: null }
        default:
          throw new Error(`Unhandled RPC in fake service: ${fn}`)
      }
    },
    from: (table) => {
      const filters = []
      const api = {
        select: () => api,
        eq: (column, value) => {
          filters.push([column, value])
          return api
        },
        is: (column, value) => {
          filters.push([column, value])
          return api
        },
        insert: async (row) => {
          if (table === 'audit_logs') world.audits.push(row)
          return { data: row, error: null }
        },
        maybeSingle: async () => ({ data: pick(table, filters)[0] || null, error: null }),
        then: (resolve, reject) => {
          const rows = pick(table, filters)
          return Promise.resolve({ data: rows, error: null, count: rows.length }).then(resolve, reject)
        },
      }
      return api
    },
    auth: {
      admin: {
        mfa: {
          listFactors: async ({ userId }) => ({
            data: { factors: userId === world.admin.auth_user_id ? world.factors.map((f) => ({ ...f })) : [] },
            error: null,
          }),
          deleteFactor: async ({ id }) => {
            world.factors = world.factors.filter((f) => f.id !== id)
            return { data: {}, error: null }
          },
        },
      },
    },
  }

  world.anon = {
    auth: {
      signInWithPassword: async ({ email, password }) => {
        if (email === world.admin.email && password === PASSWORD) {
          return { data: { session: { access_token: 'at-1', refresh_token: 'rt-1' }, user: { id: world.admin.auth_user_id } }, error: null }
        }
        return { data: { session: null, user: null }, error: { message: 'Invalid login credentials' } }
      },
    },
  }

  world.ctx = {
    configured: true,
    config: {
      configured: true,
      url: 'https://example.supabase.co',
      serviceKey: 'service',
      anonKey: 'anon',
      sessionSecret: SECRET,
      appOrigin: 'http://localhost:5173',
    },
    service: world.service,
    anon: world.anon,
  }
  return world
}

function seedSession(world, token = SESSION_TOKEN) {
  world.sessions.set(sha256(token), { id: 'seeded-session' })
  return `${SESSION_COOKIE}=${token}`
}

async function callAuth(world, method, path, { body, cookie } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.url = path
  req.headers = { host: 'localhost:5173', ...(cookie ? { cookie } : {}) }
  const res = fakeRes()
  const url = new URL(path, 'http://localhost:5173')
  try {
    const handled = await handleAuth(req, res, world.ctx, url)
    expect(handled).toBe(true)
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    res.statusCode = error.status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: error.code, message: error.message, ...(error.extra || {}) }))
  }
  return res
}

function setCookieValue(res, name) {
  const raw = res.cookies().find((cookie) => cookie.startsWith(`${name}=`))
  return raw ? decodeURIComponent(raw.split(';')[0].slice(name.length + 1)) : null
}

function cleared(res, name) {
  return res.cookies().some((cookie) => cookie.startsWith(`${name}=;`) || (cookie.startsWith(`${name}=`) && /Max-Age=0/.test(cookie)))
}

beforeEach(() => {
  holder.authed = null
})

describe('second-factor decisions', () => {
  it('requires a code when a verified factor exists, setup when the flag is on without one, and nothing when switched off', () => {
    expect(secondFactorMode({ factors: [{ id: 'f1' }], mfaEnrolled: true })).toBe('mfa_required')
    expect(secondFactorMode({ factors: [{ id: 'f1' }], mfaEnrolled: false })).toBe('mfa_required')
    expect(secondFactorMode({ factors: [], mfaEnrolled: true })).toBe('mfa_setup_required')
    expect(secondFactorMode({ factors: [], mfaEnrolled: false })).toBe('password_only')
    expect(secondFactorMode()).toBe('password_only')
  })

  it('validates the password confirmation body', () => {
    expect(parse(mfaSetupPasswordSchema, { password: 'secret' })).toEqual({ password: 'secret' })
    expect(() => parse(mfaSetupPasswordSchema, { password: '' })).toThrow(HttpError)
  })
})

describe('sign-in when two-step verification is off', () => {
  it('creates a session from the password alone and reports mfaEnrolled: false', async () => {
    const world = makeWorld({ mfaEnrolled: false, factors: [] })
    const res = await callAuth(world, 'POST', '/api/auth/login', { body: { username: 'owner', password: PASSWORD } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: 'authenticated', recoveryCodes: null })
    expect(res.json().user).toMatchObject({ username: 'owner', mfaEnrolled: false })
    expect(setCookieValue(res, SESSION_COOKIE)).toBeTruthy()
    expect(world.sessions.size).toBe(1)
    expect(world.audits.map((a) => a.action)).toEqual(['auth.password_verified', 'auth.login'])
    expect(world.audits[0].metadata.second_factor).toBe('password_only')
  })

  it('still asks for the authenticator code while a verified factor exists', async () => {
    const world = makeWorld({ mfaEnrolled: true, factors: [{ id: 'factor-1', status: 'verified' }] })
    const res = await callAuth(world, 'POST', '/api/auth/login', { body: { username: 'owner', password: PASSWORD } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ status: 'mfa_required', factorId: 'factor-1' })
    expect(world.sessions.size).toBe(0)
    expect(setCookieValue(res, PENDING_COOKIE)).toBeTruthy()
  })

  it('requires enrollment when the flag is on but no verified factor remains', async () => {
    const world = makeWorld({ mfaEnrolled: true, factors: [] })
    const res = await callAuth(world, 'POST', '/api/auth/login', { body: { username: 'owner', password: PASSWORD } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ status: 'mfa_setup_required' })
    expect(world.sessions.size).toBe(0)
    expect(setCookieValue(res, PENDING_COOKIE)).toBeTruthy()
  })
})

describe('turning two-step verification on from Settings', () => {
  it('confirms the password, enrolls a factor, verifies a code, and issues recovery codes', async () => {
    const world = makeWorld({ mfaEnrolled: false, factors: [] })
    const sessionCookie = seedSession(world)

    const wrong = await callAuth(world, 'POST', '/api/auth/mfa/setup', { cookie: sessionCookie, body: { password: 'not-the-password' } })
    expect(wrong.statusCode).toBe(400)
    expect(wrong.json().error).toBe('invalid_current_password')
    expect(world.factors).toHaveLength(0)

    const started = await callAuth(world, 'POST', '/api/auth/mfa/setup', { cookie: sessionCookie, body: { password: PASSWORD } })
    expect(started.statusCode).toBe(200)
    expect(started.json()).toMatchObject({ factorId: 'factor-new', secret: 'JBSWY3DPEHPK3PXP' })
    expect(started.json().qrCode).toMatch(/^data:image\/svg\+xml/)
    const setupCookie = setCookieValue(started, MFA_SETUP_COOKIE)
    expect(setupCookie).toBeTruthy()
    expect(world.factors).toHaveLength(1)
    expect(world.factors[0].status).toBe('unverified')
    expect(world.admin.mfa_enrolled).toBe(false)

    // The code can only be verified together with the encrypted setup cookie.
    const noCookie = await callAuth(world, 'POST', '/api/auth/mfa/setup/verify', { cookie: sessionCookie, body: { factorId: 'factor-new', code: '123456' } })
    expect(noCookie.statusCode).toBe(401)
    expect(noCookie.json().error).toBe('setup_expired')

    const bothCookies = `${sessionCookie}; ${MFA_SETUP_COOKIE}=${setupCookie}`
    const badCode = await callAuth(world, 'POST', '/api/auth/mfa/setup/verify', { cookie: bothCookies, body: { factorId: 'factor-new', code: '000000' } })
    expect(badCode.statusCode).toBe(401)
    expect(badCode.json().error).toBe('invalid_code')
    expect(world.admin.mfa_enrolled).toBe(false)

    const verified = await callAuth(world, 'POST', '/api/auth/mfa/setup/verify', { cookie: bothCookies, body: { factorId: 'factor-new', code: '123456' } })
    expect(verified.statusCode).toBe(200)
    expect(verified.json().status).toBe('enabled')
    expect(verified.json().mfaEnrolled).toBe(true)
    expect(verified.json().recoveryCodes).toHaveLength(10)
    expect(world.admin.mfa_enrolled).toBe(true)
    expect(world.factors).toEqual([expect.objectContaining({ id: 'factor-new', status: 'verified' })])
    expect(world.recoveryCodes).toHaveLength(10)
    expect(cleared(verified, MFA_SETUP_COOKIE)).toBe(true)
    expect(world.audits.map((a) => a.action)).toEqual(['auth.mfa_enrollment_started', 'auth.mfa_enabled'])

    // From now on, signing in asks for the authenticator code.
    const login = await callAuth(world, 'POST', '/api/auth/login', { body: { username: 'owner', password: PASSWORD } })
    expect(login.json()).toEqual({ status: 'mfa_required', factorId: 'factor-new' })
  })

  it('refuses to start a second enrollment when an authenticator is already verified', async () => {
    const world = makeWorld({ mfaEnrolled: true, factors: [{ id: 'factor-1', status: 'verified' }] })
    const sessionCookie = seedSession(world)
    const res = await callAuth(world, 'POST', '/api/auth/mfa/setup', { cookie: sessionCookie, body: { password: PASSWORD } })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toBe('mfa_already_enrolled')
  })

  it('cleans up an abandoned enrollment on cancel and requires a session', async () => {
    const world = makeWorld({ mfaEnrolled: false, factors: [{ id: 'factor-old', status: 'unverified' }] })
    const anonymous = await callAuth(world, 'POST', '/api/auth/mfa/setup/cancel')
    expect(anonymous.statusCode).toBe(401)

    const sessionCookie = seedSession(world)
    const started = await callAuth(world, 'POST', '/api/auth/mfa/setup', { cookie: sessionCookie, body: { password: PASSWORD } })
    const setupCookie = setCookieValue(started, MFA_SETUP_COOKIE)
    expect(world.factors.map((f) => f.id)).toEqual(['factor-new'])

    const cancelled = await callAuth(world, 'POST', '/api/auth/mfa/setup/cancel', { cookie: `${sessionCookie}; ${MFA_SETUP_COOKIE}=${setupCookie}` })
    expect(cancelled.statusCode).toBe(200)
    expect(world.factors).toHaveLength(0)
    expect(world.admin.mfa_enrolled).toBe(false)
    expect(cleared(cancelled, MFA_SETUP_COOKIE)).toBe(true)
  })
})

describe('turning two-step verification off from Settings', () => {
  it('removes factors and recovery codes, flips the flag, and lets the password sign in alone', async () => {
    const world = makeWorld({ mfaEnrolled: true, factors: [{ id: 'factor-1', status: 'verified' }, { id: 'factor-2', status: 'unverified' }] })
    world.recoveryCodes = generateRecoveryCodes(SECRET).hashes.map((hash, index) => ({ id: `rc-${index}`, code_hash: hash, used_at: null }))
    const sessionCookie = seedSession(world)

    const res = await callAuth(world, 'POST', '/api/auth/mfa/disable', { cookie: sessionCookie })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, mfaEnrolled: false })
    expect(world.factors).toHaveLength(0)
    expect(world.recoveryCodes).toHaveLength(0)
    expect(world.admin.mfa_enrolled).toBe(false)
    expect(cleared(res, MFA_SETUP_COOKIE)).toBe(true)
    expect(cleared(res, PENDING_COOKIE)).toBe(true)
    expect(world.audits.at(-1)).toMatchObject({ action: 'auth.mfa_disabled', actor_admin_id: 'admin-1' })

    const login = await callAuth(world, 'POST', '/api/auth/login', { body: { username: 'owner', password: PASSWORD } })
    expect(login.statusCode).toBe(200)
    expect(login.json()).toMatchObject({ status: 'authenticated', user: { mfaEnrolled: false } })
    expect(world.sessions.size).toBe(2) // seeded session + the new password-only session
  })

  it('rejects anonymous requests', async () => {
    const world = makeWorld({ mfaEnrolled: true, factors: [{ id: 'factor-1', status: 'verified' }] })
    const res = await callAuth(world, 'POST', '/api/auth/mfa/disable')
    expect(res.statusCode).toBe(401)
    expect(world.factors).toHaveLength(1)
    expect(world.admin.mfa_enrolled).toBe(true)
  })
})

describe('recovery codes keep two-step verification required', () => {
  it('deletes the old factor but keeps the account out of password-only mode until a new one is enrolled', async () => {
    const { codes, hashes } = generateRecoveryCodes(SECRET)
    const world = makeWorld({ mfaEnrolled: true, factors: [{ id: 'factor-1', status: 'verified' }] })
    world.recoveryCodes = hashes.map((hash, index) => ({ id: `rc-${index}`, code_hash: hash, used_at: null }))

    const login = await callAuth(world, 'POST', '/api/auth/login', { body: { username: 'owner', password: PASSWORD } })
    expect(login.json().status).toBe('mfa_required')
    const pendingCookie = setCookieValue(login, PENDING_COOKIE)

    const recovery = await callAuth(world, 'POST', '/api/auth/recovery/use', { cookie: `${PENDING_COOKIE}=${pendingCookie}`, body: { code: codes[0] } })
    expect(recovery.statusCode).toBe(200)
    expect(recovery.json()).toEqual({ status: 'mfa_setup_required' })
    expect(world.factors).toHaveLength(0)
    expect(world.admin.mfa_enrolled).toBe(true)

    // Abandoning the recovery flow must not drop the account to password-only.
    const retry = await callAuth(world, 'POST', '/api/auth/login', { body: { username: 'owner', password: PASSWORD } })
    expect(retry.json()).toEqual({ status: 'mfa_setup_required' })
    expect(world.sessions.size).toBe(0)

    // Finishing enrollment after that fresh login still hands out 10 new codes.
    const retryPending = setCookieValue(retry, PENDING_COOKIE)
    const pendingOnly = `${PENDING_COOKIE}=${retryPending}`
    const enroll = await callAuth(world, 'POST', '/api/auth/mfa/enroll', { cookie: pendingOnly })
    expect(enroll.statusCode).toBe(200)
    const verified = await callAuth(world, 'POST', '/api/auth/mfa/verify', { cookie: pendingOnly, body: { factorId: 'factor-new', code: '123456' } })
    expect(verified.statusCode).toBe(200)
    expect(verified.json()).toMatchObject({ status: 'authenticated', user: { mfaEnrolled: true } })
    expect(verified.json().recoveryCodes).toHaveLength(10)
    expect(world.recoveryCodes).toHaveLength(10)
    expect(world.admin.mfa_enrolled).toBe(true)
  })
})
