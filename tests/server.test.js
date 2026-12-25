import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { getConfig } from '../server/config.js'
import {
  decryptJson,
  encryptJson,
  escapeLike,
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizePhone,
  normalizeRecoveryCode,
  normalizeUsername,
  passwordProblem,
  randomToken,
  safeEqualHex,
  sha256,
} from '../server/crypto.js'
import {
  HttpError,
  assertSameOrigin,
  clearCookie,
  parseCookies,
  serializeCookie,
} from '../server/http.js'
import { route } from '../server/router.js'
import { createContext, mapDbError } from '../server/supabase.js'
import { customerPatchSchema, parse, publicReservationSchema, trackSchema, unitSchema } from '../server/validation.js'
import { buildReservation, leadMailto, newIdempotencyKey, validateLead } from '../src/lib/leads.js'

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
  }
}

async function callRoute(method, path, { env = {}, headers = {}, body } = {}) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
  const req = Readable.from(payload ? [payload] : [])
  req.method = method
  req.url = path
  req.headers = { host: 'localhost:5173', ...headers }
  const res = fakeRes()
  const url = new URL(path, 'http://localhost:5173')
  try {
    await route(req, res, createContext(env), url)
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    res.statusCode = error.status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: error.code, message: error.message, ...(error.extra || {}) }))
  }
  return res
}

const SECRET = 'x'.repeat(48)

describe('server configuration', () => {
  it('is not configured without the required server secrets', () => {
    const config = getConfig({})
    expect(config.configured).toBe(false)
    expect(config.supabaseConfigured).toBe(false)
    expect(config.sessionSecretValid).toBe(false)

    const partial = getConfig({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'anon',
      SUPABASE_SERVICE_ROLE_KEY: 'service',
      ADMIN_SESSION_SECRET: 'too-short',
    })
    expect(partial.supabaseConfigured).toBe(true)
    expect(partial.configured).toBe(false)

    const full = getConfig({
      SUPABASE_URL: 'https://example.supabase.co/',
      SUPABASE_ANON_KEY: 'anon',
      SUPABASE_SERVICE_ROLE_KEY: 'service',
      ADMIN_SESSION_SECRET: SECRET,
    })
    expect(full.configured).toBe(true)
    expect(full.url).toBe('https://example.supabase.co')
  })

  it('uses only SUPABASE_SERVICE_ROLE_KEY for the service key (never a VITE_ variable)', () => {
    const config = getConfig({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'anon',
      VITE_SUPABASE_SERVICE_ROLE_KEY: 'leaked',
      ADMIN_SESSION_SECRET: SECRET,
    })
    expect(config.serviceKey).toBe('')
    expect(config.configured).toBe(false)
  })
})

describe('crypto helpers', () => {
  it('hashes and compares tokens safely', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(safeEqualHex(sha256('abc'), sha256('abc'))).toBe(true)
    expect(safeEqualHex(sha256('abc'), sha256('abd'))).toBe(false)
    expect(safeEqualHex('short', 'longer')).toBe(false)
    expect(randomToken(32)).not.toBe(randomToken(32))
    expect(randomToken(32)).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('encrypts pending-login state with AES-GCM and rejects tampering or wrong secrets', () => {
    const token = encryptJson({ adminUserId: 'abc', mode: 'mfa' }, SECRET)
    expect(token.split('.')).toHaveLength(3)
    expect(token).not.toContain('adminUserId')
    expect(decryptJson(token, SECRET)).toEqual({ adminUserId: 'abc', mode: 'mfa' })
    expect(decryptJson(token, 'y'.repeat(48))).toBeNull()
    const parts = token.split('.')
    parts[2] = `${parts[2].slice(0, -2)}${parts[2].endsWith('AA') ? 'BB' : 'AA'}`
    expect(decryptJson(parts.join('.'), SECRET)).toBeNull()
    expect(decryptJson('garbage', SECRET)).toBeNull()
  })

  it('enforces strong owner passwords', () => {
    expect(passwordProblem('short')).toMatch(/12 characters/)
    expect(passwordProblem('alllowercase12345')).toMatch(/Mix at least three/)
    expect(passwordProblem('a'.repeat(129))).toMatch(/128 characters/)
    expect(passwordProblem('password1234')).toMatch(/Mix at least three/)
    expect(passwordProblem('Aa1!Aa1!Aa1!')).toBeNull()
    expect(passwordProblem('Correct-Horse-Battery-9')).toBeNull()
  })

  it('generates and normalizes recovery codes', () => {
    const { codes, hashes } = generateRecoveryCodes(SECRET)
    expect(codes).toHaveLength(10)
    expect(new Set(codes).size).toBe(10)
    expect(codes[0]).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/)
    expect(hashRecoveryCode(codes[0].toLowerCase().replace('-', ' '), SECRET)).toBe(hashes[0])
    expect(normalizeRecoveryCode(' ab-cd ')).toBe('ABCD')
  })

  it('normalizes user input safely', () => {
    expect(normalizeUsername('  Owner.Name ')).toBe('owner.name')
    expect(normalizePhone('+1 (281) 555-0101')).toBe('2815550101')
    expect(normalizePhone('abc')).toBeNull()
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\')
  })
})

describe('cookies and same-origin checks', () => {
  it('serializes hardened cookies and clears them', () => {
    const cookie = serializeCookie('schultz_admin_session', 'a b', { maxAge: 600, path: '/' })
    expect(cookie).toContain('schultz_admin_session=a%20b')
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Strict')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('Max-Age=600')
    expect(serializeCookie('x', '1', { secure: false })).not.toContain('Secure')
    expect(clearCookie('x')).toContain('Max-Age=0')
    expect(parseCookies({ headers: { cookie: 'a=1; b=hello%20world; c' } })).toEqual({ a: '1', b: 'hello world' })
  })

  it('rejects cross-origin and cross-site mutation requests', () => {
    const config = { appOrigin: 'https://admin.example.com' }
    expect(() => assertSameOrigin({ method: 'GET', headers: { origin: 'https://evil.test' } }, config)).not.toThrow()
    expect(() => assertSameOrigin({ method: 'POST', headers: {} }, config)).not.toThrow()
    expect(() => assertSameOrigin({ method: 'POST', headers: { host: 'admin.example.com', origin: 'https://admin.example.com' } }, config)).not.toThrow()
    expect(() => assertSameOrigin({ method: 'POST', headers: { host: 'localhost:5173', origin: 'http://localhost:5173' } }, config)).not.toThrow()
    expect(() => assertSameOrigin({ method: 'POST', headers: { host: 'admin.example.com', origin: 'https://evil.test' } }, config)).toThrow(HttpError)
    expect(() => assertSameOrigin({ method: 'POST', headers: { host: 'admin.example.com', 'sec-fetch-site': 'cross-site' } }, config)).toThrow(/origin/i)
    expect(() => assertSameOrigin({ method: 'POST', headers: { host: 'admin.example.com', origin: 'not a url' } }, config)).toThrow(HttpError)
  })
})

describe('request validation', () => {
  it('preserves omitted contact and notes fields when archiving a customer', () => {
    expect(parse(customerPatchSchema, { archived: true })).toEqual({ archived: true })
    expect(parse(customerPatchSchema, { archived: false })).toEqual({ archived: false })
    expect(parse(customerPatchSchema, { email: '', phone: '', notes: '' })).toEqual({
      email: null, phone: null, notes: null,
    })
  })

  it('accepts a valid public reservation with email or phone', () => {
    const base = { fullName: 'Dana Example', email: 'Dana@Example.com', idempotencyKey: newIdempotencyKey() }
    const emailOnly = parse(publicReservationSchema, base)
    expect(emailOnly.email).toBe('dana@example.com')
    expect(emailOnly.phone).toBeNull()
    expect(emailOnly.preferredMoveInDate).toBeNull()
    expect(emailOnly.message).toBeNull()

    const phoneOnly = parse(publicReservationSchema, { ...base, email: '', phone: '281-555-0101', unitTypeId: 'commercial-40' })
    expect(phoneOnly.email).toBeNull()
    expect(phoneOnly.phone).toBe('281-555-0101')
  })

  it('rejects invalid reservations with friendly field errors', () => {
    const bad = (overrides) => () => parse(publicReservationSchema, { fullName: 'Dana', email: 'dana@example.com', idempotencyKey: newIdempotencyKey(), ...overrides })
    expect(bad({ fullName: 'A' })).toThrow(/full name/i)
    expect(bad({ email: '', phone: '' })).toThrow(/phone number or an email/i)
    expect(bad({ idempotencyKey: 'nope' })).toThrow(/validation_error|uuid|invalid/i)
    expect(bad({ preferredMoveInDate: '12/25/2026' })).toThrow(/valid date/i)
    try {
      bad({ message: 'x'.repeat(2001) })()
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError)
      expect(error.status).toBe(400)
      expect(error.code).toBe('validation_error')
      expect(Object.keys(error.extra.fields).length).toBeGreaterThan(0)
    }
  })

  it('validates analytics events and unit payloads', () => {
    expect(parse(trackSchema, { event: 'page_view' }).path).toBe('/')
    expect(() => parse(trackSchema, { event: 'purchase' })).toThrow(HttpError)
    const unit = parse(unitSchema, { unitNumber: 'C-1', categoryId: 'commercial', unitTypeId: 'commercial-40', monthlyPriceCents: 15000 })
    expect(unit).toMatchObject({ unitNumber: 'C-1', status: 'available', monthlyPriceCents: 15000 })
    expect(() => parse(unitSchema, { unitNumber: '', categoryId: 'commercial', unitTypeId: 'commercial-40' })).toThrow(HttpError)
    expect(() => parse(unitSchema, { unitNumber: 'C-1', categoryId: 'commercial', unitTypeId: 'commercial-40', monthlyPriceCents: 12.5 })).toThrow(HttpError)
  })

  it('maps database error tokens to friendly HTTP errors', () => {
    expect(mapDbError({ message: 'unit_not_available' })).toMatchObject({ status: 409, code: 'unit_not_available' })
    expect(mapDbError({ message: 'owner_already_provisioned' })).toMatchObject({ status: 409, code: 'owner_already_provisioned' })
    expect(mapDbError({ message: 'invalid_email' })).toMatchObject({ status: 400, code: 'invalid_email' })
    expect(mapDbError({ message: 'admin_not_found' })).toMatchObject({ status: 404, code: 'admin_not_found' })
    expect(mapDbError({ code: '23505', message: 'duplicate key value' })).toMatchObject({ status: 409, code: 'conflict' })
    expect(mapDbError({ message: 'weird internal thing' })).toMatchObject({ status: 500, code: 'server_error' })
  })
})

describe('public form payload builder', () => {
  it('splits a combined contact into email or phone and keeps the idempotency key', () => {
    const key = newIdempotencyKey()
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    const byEmail = buildReservation({ name: ' Dana ', contact: 'Dana@Example.com', need: 'Commercial Warehouse, 14\' × 40\'', unitTypeId: 'commercial-40', details: ' Hi ', source: 'unit', idempotencyKey: key })
    expect(byEmail).toEqual({
      fullName: 'Dana',
      email: 'dana@example.com',
      phone: null,
      unitTypeId: 'commercial-40',
      requestedSize: null,
      preferredMoveInDate: null,
      message: 'Hi',
      source: 'unit',
      idempotencyKey: key,
    })
    const byPhone = buildReservation({ name: 'Dana', contact: '281-555-0101', need: '28 ft travel trailer', details: '', source: 'general', idempotencyKey: key })
    expect(byPhone.email).toBeNull()
    expect(byPhone.phone).toBe('281-555-0101')
    expect(byPhone.unitTypeId).toBeNull()
    expect(byPhone.requestedSize).toBe('28 ft travel trailer')
    expect(byPhone.message).toBeNull()
    const notSure = buildReservation({ name: 'Dana', contact: 'dana@example.com', need: 'Not sure yet', details: '', source: 'general', idempotencyKey: key })
    expect(notSure.requestedSize).toBeNull()
  })

  it('validates the public form fields and builds an email fallback', () => {
    expect(validateLead({ name: '', contact: 'dana@example.com', need: 'Vault' })).toHaveProperty('name')
    expect(validateLead({ name: 'Dana', contact: '123', need: 'Vault' })).toHaveProperty('contact')
    expect(validateLead({ name: 'Dana', contact: 'dana@example.com', need: '' })).toHaveProperty('need')
    expect(validateLead({ name: 'Dana', contact: '281-555-0101', need: 'Vault' })).toEqual({})
    const mailto = leadMailto({ name: 'Dana', contact: 'dana@example.com', need: 'Vault', details: 'Friday' })
    expect(mailto).toMatch(/^mailto:schultzstorage@outlook\.com\?subject=/)
    expect(decodeURIComponent(mailto)).toContain('Details: Friday')
  })
})

describe('API behavior when Supabase is not configured', () => {
  it('reports health without leaking secrets', async () => {
    const res = await callRoute('GET', '/api/health', { env: {} })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ ok: true, configured: false, supabaseConfigured: false, sessionSecretValid: false })
    expect(Object.keys(res.headers)).not.toContain('set-cookie')
  })

  it('returns clear not-configured errors for catalog, reservations and admin routes', async () => {
    const catalog = await callRoute('GET', '/api/public/catalog', { env: {} })
    expect(catalog.statusCode).toBe(503)
    expect(catalog.json().error).toBe('not_configured')

    const reserve = await callRoute('POST', '/api/public/reservations', { env: {}, body: { fullName: 'Dana' } })
    expect(reserve.statusCode).toBe(503)
    expect(reserve.json().error).toBe('not_configured')

    const admin = await callRoute('GET', '/api/admin/overview', { env: {} })
    expect(admin.statusCode).toBe(503)
    expect(admin.json().error).toBe('not_configured')

    const authConfig = await callRoute('GET', '/api/auth/config', { env: {} })
    expect(authConfig.statusCode).toBe(200)
    expect(authConfig.json()).toMatchObject({ configured: false })
  })

  it('accepts but does not store analytics when unconfigured, and retires old endpoints', async () => {
    const track = await callRoute('POST', '/api/public/track', { env: {}, body: { event: 'page_view', path: '/' } })
    expect(track.statusCode).toBe(202)
    expect(track.json()).toEqual({ ok: true, tracked: false })

    const retired = await callRoute('POST', '/api/leads', { env: {}, body: {} })
    expect(retired.statusCode).toBe(410)
    expect(retired.json().error).toBe('endpoint_retired')

    const missing = await callRoute('GET', '/api/does-not-exist', { env: {} })
    expect(missing.statusCode).toBe(404)
  })
})
