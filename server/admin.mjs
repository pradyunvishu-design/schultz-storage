import { createHash, timingSafeEqual } from 'node:crypto'
import { json, readPayload } from './http.mjs'
import { readOfficeRecords } from './records.mjs'

const WINDOW_MS = 10 * 60 * 1000
const PER_IP_LIMIT = 20
const GLOBAL_LIMIT = 60
const hits = new Map()
let globalHits = []

function clientIp(req) {
  return req.socket?.remoteAddress || 'unknown'
}

function allow(ip) {
  const now = Date.now()
  globalHits = globalHits.filter((time) => now - time < WINDOW_MS)
  if (globalHits.length >= GLOBAL_LIMIT) return false
  const recent = (hits.get(ip) || []).filter((time) => now - time < WINDOW_MS)
  if (recent.length >= PER_IP_LIMIT) {
    hits.set(ip, recent)
    return false
  }
  recent.push(now)
  hits.set(ip, recent)
  globalHits.push(now)
  return true
}

function adminPassword() {
  return String(process.env.ADMIN_PASSWORD || '').trim()
}

function codeMatches(given) {
  const expected = adminPassword()
  if (!expected || typeof given !== 'string') return false
  const left = createHash('sha256').update(given).digest()
  const right = createHash('sha256').update(expected).digest()
  return timingSafeEqual(left, right)
}

export async function handleAdmin(req, res) {
  if (req.method !== 'POST') {
    json(res, 405, { error: 'Use POST.' })
    return
  }
  if (!adminPassword()) {
    json(res, 503, { error: 'The office page is not open yet.' })
    return
  }
  if (!allow(clientIp(req))) {
    json(res, 429, { error: 'Too many sign-in attempts. Try again shortly.' })
    return
  }
  let payload
  try {
    payload = await readPayload(req)
  } catch {
    json(res, 400, { error: 'Enter the office sign-in code.' })
    return
  }
  if (!codeMatches(payload?.code)) {
    json(res, 401, { error: 'That office sign-in code did not match.' })
    return
  }
  try {
    json(res, 200, await readOfficeRecords())
  } catch {
    console.error('Could not read office records')
    json(res, 500, { error: 'Could not open the office page.' })
  }
}
