import { sql } from './db.mjs'
import { clip, json, readPayload } from './http.mjs'

const WINDOW_MS = 10 * 60 * 1000
const PER_IP_LIMIT = 30
const GLOBAL_LIMIT = 80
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

function validContact(contact) {
  const isEmail = /^\S+@\S+\.\S+$/.test(contact)
  const isPhone = /^[\d\s()+.-]+$/.test(contact) && contact.replace(/\D/g, '').length >= 10
  return isEmail || isPhone
}

export async function saveLead(lead) {
  const name = clip(lead.name, 120)
  const contact = clip(lead.contact, 160)
  const need = clip(lead.need, 200)
  const details = clip(lead.details, 1000)
  const source = clip(lead.source, 40)
  const page = clip(lead.page, 300)
  if (!name || !need || !validContact(contact)) {
    const error = new Error('invalid lead')
    error.status = 400
    throw error
  }
  const rows = await sql(
    `insert into leads (name, contact, need, details, source, page)
     values ($1, $2, $3, $4, $5, $6)
     returning id, created_at`,
    [name, contact, need, details || null, source || null, page || null],
  )
  return rows[0]
}

export async function saveChat(question, answer, replySource) {
  await sql(
    `insert into chat_messages (question, answer, reply_source)
     values ($1, $2, $3)`,
    [clip(question, 500), clip(answer, 2000), clip(replySource, 20) || null],
  )
}

export async function handleLeads(req, res) {
  if (req.method !== 'POST') {
    json(res, 405, { error: 'Use POST.' })
    return
  }
  if (!allow(clientIp(req))) {
    json(res, 429, { error: 'Too many requests. Call 281-415-6398 or try again shortly.' })
    return
  }
  try {
    const payload = await readPayload(req)
    const saved = await saveLead(payload || {})
    json(res, 200, { delivered: true, id: saved.id })
  } catch (error) {
    json(res, error.status || 500, { error: error.status === 400 ? 'Check the form and try again.' : 'Could not save that request.' })
  }
}
