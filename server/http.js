export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code)
    this.status = status
    this.code = code
    this.extra = extra
  }
}

export function parseCookies(req) {
  const header = req.headers?.cookie || ''
  const out = {}
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (!key) continue
    try {
      out[key] = decodeURIComponent(value)
    } catch {
      out[key] = value
    }
  }
  return out
}

export function serializeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path || '/'}`, 'HttpOnly', 'SameSite=Strict']
  if (options.maxAge != null) parts.push(`Max-Age=${Math.floor(options.maxAge)}`)
  if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`)
  if (options.secure !== false) parts.push('Secure')
  return parts.join('; ')
}

export function clearCookie(name, options = {}) {
  return serializeCookie(name, '', { ...options, maxAge: 0 })
}

export function getClientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim()
  if (typeof req.headers?.['x-real-ip'] === 'string') return req.headers['x-real-ip']
  return req.socket?.remoteAddress || 'unknown'
}

export function requestUrl(req) {
  const host = req.headers?.host || 'localhost'
  const proto = req.headers?.['x-forwarded-proto'] || (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')
  return new URL(req.url || '/', `${proto}://${host}`)
}

export async function readBody(req, limitBytes = 1024 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      if (Buffer.byteLength(req.body) > limitBytes) throw new HttpError(413, 'payload_too_large', 'That request is too large.')
      if (!req.body.length) return {}
      try {
        return JSON.parse(req.body.toString())
      } catch {
        throw new HttpError(400, 'invalid_json', 'The request body must be valid JSON.')
      }
    }
    if (typeof req.body === 'object') return req.body
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limitBytes) throw new HttpError(413, 'payload_too_large', 'That request is too large.')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid_json', 'The request body must be valid JSON.')
  }
}

export function sendJson(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  for (const [key, value] of Object.entries(headers)) {
    if (value == null) continue
    if (Array.isArray(value)) res.setHeader(key, value)
    else res.setHeader(key, value)
  }
  res.end(body)
}

export function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', headers = {}) {
  res.statusCode = status
  res.setHeader('Content-Type', contentType)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  res.end(text)
}

export function redirect(res, location, status = 302, headers = {}) {
  res.statusCode = status
  res.setHeader('Location', location)
  res.setHeader('Cache-Control', 'no-store')
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  res.end()
}

export function appendSetCookie(res, cookie) {
  const existing = res.getHeader('Set-Cookie')
  if (!existing) res.setHeader('Set-Cookie', [cookie])
  else res.setHeader('Set-Cookie', [...(Array.isArray(existing) ? existing : [String(existing)]), cookie])
}

export function assertSameOrigin(req, config) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return
  const fetchSite = String(req.headers?.['sec-fetch-site'] || '').toLowerCase()
  if (fetchSite === 'cross-site') throw new HttpError(403, 'bad_origin', 'Request origin is not allowed.')
  const origin = req.headers?.origin
  if (!origin) return // Non-browser clients and server-to-server requests.
  let originHost
  try {
    originHost = new URL(origin).host
  } catch {
    throw new HttpError(403, 'bad_origin', 'Request origin is not allowed.')
  }
  const host = req.headers?.host
  const allowed = new Set()
  if (host) allowed.add(host)
  if (config.appOrigin) {
    try {
      allowed.add(new URL(config.appOrigin).host)
    } catch {
      // Ignore malformed optional config.
    }
  }
  if (!allowed.has(originHost)) throw new HttpError(403, 'bad_origin', 'Request origin is not allowed.')
}

export function clientIpHash(req, secret) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim()
  const ip = forwarded || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || 'unknown'
  return hmacSimple(`${ip}`, secret)
}

import crypto from 'node:crypto'
function hmacSimple(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex')
}
