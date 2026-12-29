import crypto from 'node:crypto'

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url')
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex')
}

export function hmac(value, secret) {
  return crypto.createHmac('sha256', secret).update(String(value)).digest('hex')
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

function encryptionKey(secret) {
  return crypto.createHash('sha256').update(`schultz-pending-v1:${secret}`).digest()
}

export function encryptJson(value, secret) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(secret), iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [iv, tag, ciphertext].map((b) => b.toString('base64url')).join('.')
}

export function decryptJson(value, secret) {
  try {
    const [iv, tag, ciphertext] = String(value).split('.').map((p) => Buffer.from(p, 'base64url'))
    if (!iv || !tag || !ciphertext) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(secret), iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    return JSON.parse(plain)
  } catch {
    return null
  }
}

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase()
}

export function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase()
  return email || null
}

export function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '')
  if (!digits) return null
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1)
  return digits
}

export function passwordProblem(password) {
  const value = String(password || '')
  if (value.length < 12) return 'Use at least 12 characters.'
  if (value.length > 128) return 'Use 128 characters or fewer.'
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(value)).length
  if (classes < 3) return 'Mix at least three of: lowercase, uppercase, numbers, symbols.'
  if (/^(.)\1+$/.test(value)) return 'Choose a less predictable password.'
  return null
}

// Recovery codes: 10 codes, each 10 unambiguous characters (~50 bits of entropy).
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function makeRecoveryCode() {
  let raw = ''
  for (let i = 0; i < 10; i += 1) raw += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)]
  return `${raw.slice(0, 5)}-${raw.slice(5)}`
}

export function normalizeRecoveryCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function hashRecoveryCode(code, secret) {
  return hmac(`recovery:${normalizeRecoveryCode(code)}`, secret)
}

export function generateRecoveryCodes(secret, count = 10) {
  const codes = Array.from({ length: count }, () => makeRecoveryCode())
  return { codes, hashes: codes.map((code) => hashRecoveryCode(code, secret)) }
}

export function escapeLike(value) {
  return String(value || '').replace(/[\\%_]/g, (m) => `\\${m}`)
}
