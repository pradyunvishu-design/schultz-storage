import { business } from '../data/site'

/*
 * Forms post to the site inbox. VITE_LEAD_ENDPOINT can still point at another URL
 * that accepts the same JSON body.
 */
const endpoint = import.meta.env.VITE_LEAD_ENDPOINT || '/api/leads'

export async function submitLead(lead) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...lead, page: window.location.href }),
  })
  if (!res.ok) throw new Error(`Lead endpoint returned ${res.status}`)
  return { delivered: true }
}

export function leadMailto({ name, contact, need, details }) {
  const body = [`Name: ${name}`, `Phone or email: ${contact}`, `Looking for: ${need}`, details && `Details: ${details}`]
    .filter(Boolean)
    .join('\n')
  return `mailto:${business.email}?subject=${encodeURIComponent(`Availability request: ${need}`)}&body=${encodeURIComponent(body)}`
}

export function validateLead({ name, contact, need }) {
  const errors = {}
  if (!name.trim()) errors.name = 'Enter your name.'
  const isEmail = /^\S+@\S+\.\S+$/.test(contact.trim())
  const isPhone = /^[\d\s()+.-]+$/.test(contact.trim()) && contact.replace(/\D/g, '').length >= 10
  if (!isEmail && !isPhone) errors.contact = 'Enter a 10-digit phone number or an email address.'
  if (!need.trim()) errors.need = "Tell us what you’re storing or the size you need."
  return errors
}
