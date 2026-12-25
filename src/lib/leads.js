import { business } from '../data/site'

/*
 * Reservation and inquiry requests go to our own API, which validates them and
 * commits them to Supabase. Nothing is reported as received until the database
 * confirms it. When the backend is not connected yet, the form falls back to a
 * pre-written email (the existing behavior of the public site).
 */
const isEmail = (value) => /^\S+@\S+\.\S+$/.test(value.trim())

export function buildReservation(lead) {
  const contact = String(lead.contact || '').trim()
  const email = isEmail(contact) ? contact.toLowerCase() : null
  const phone = email ? null : contact
  const need = String(lead.need || '').trim()
  const notSure = !need || /^not sure yet$/i.test(need)
  return {
    fullName: String(lead.name || '').trim(),
    email,
    phone,
    unitTypeId: lead.unitTypeId || null,
    requestedSize: lead.unitTypeId || notSure ? null : need.slice(0, 160),
    preferredMoveInDate: lead.preferredMoveInDate || null,
    message: String(lead.details || '').trim().slice(0, 2000) || null,
    source: String(lead.source || 'website').slice(0, 40),
    idempotencyKey: lead.idempotencyKey,
  }
}

export async function submitLead(lead) {
  let res
  try {
    res = await fetch('/api/public/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(buildReservation(lead)),
    })
  } catch {
    throw new Error('We couldn’t reach the server. Check your connection and try again.')
  }
  let body = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (res.ok && body?.ok) {
    return {
      delivered: true,
      reference: body.reference,
      status: body.status,
      kind: body.kind,
      message: body.message,
      statusCode: res.status,
    }
  }
  // Backend not connected (local preview or before setup): show the email fallback.
  if (res.status === 503 && body?.error === 'not_configured') {
    return { delivered: false, reason: 'not_configured' }
  }
  throw new Error(body?.message || 'That didn’t go through. Try again, or call us.')
}

export function leadMailto({ name, contact, need, preferredMoveInDate, details }) {
  const body = [`Name: ${name}`, `Phone or email: ${contact}`, `Looking for: ${need}`, preferredMoveInDate && `Preferred move-in: ${preferredMoveInDate}`, details && `Details: ${details}`]
    .filter(Boolean)
    .join('\n')
  return `mailto:${business.email}?subject=${encodeURIComponent(`Availability request: ${need}`)}&body=${encodeURIComponent(body)}`
}

export function validateLead({ name, contact, need }) {
  const errors = {}
  if (!name.trim()) errors.name = 'Enter your name.'
  const isEmailOk = /^\S+@\S+\.\S+$/.test(contact.trim())
  const isPhoneOk = /^[\d\s()+.-]+$/.test(contact.trim()) && contact.replace(/\D/g, '').length >= 10
  if (!isEmailOk && !isPhoneOk) errors.contact = 'Enter a 10-digit phone number or an email address.'
  if (!need.trim()) errors.need = "Tell us what you’re storing or the size you need."
  return errors
}

/* UUID v4 for idempotent retries. crypto.randomUUID needs a secure context; fall back to getRandomValues. */
export function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
