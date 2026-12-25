import { answerQuestion } from '../src/lib/assistant.js'
import { systemPrompt } from './facts.mjs'
import { saveChat } from './leads.mjs'

const OPENROUTER_MODEL = 'google/gemma-4-26b-a4b-it:free'
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const MAX_MESSAGES = 12
const MAX_CHARS = 500
const WINDOW_MS = 10 * 60 * 1000
const PER_IP_LIMIT = 20
const GLOBAL_LIMIT = 80
const RETRY_STATUSES = new Set([429, 502, 503])
const RETRY_DELAYS_MS = [1200, 2800, 5000]

const hits = new Map()
let globalHits = []

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function clientIp(req) {
  return req.socket?.remoteAddress || 'unknown'
}

function allow(ip) {
  const now = Date.now()
  globalHits = globalHits.filter((t) => now - t < WINDOW_MS)
  if (globalHits.length >= GLOBAL_LIMIT) return false
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS)
  if (recent.length >= PER_IP_LIMIT) {
    hits.set(ip, recent)
    return false
  }
  recent.push(now)
  hits.set(ip, recent)
  globalHits.push(now)
  return true
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 8192) {
        reject(Object.assign(new Error('too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function cleanMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_MESSAGES) return null
  const messages = []
  for (const item of input) {
    const role = item?.role === 'assistant' ? 'assistant' : item?.role === 'user' ? 'user' : null
    const text = typeof item?.text === 'string' ? item.text.trim() : ''
    if (!role || !text || text.length > MAX_CHARS) return null
    messages.push({ role, text })
  }
  if (messages.at(-1)?.role !== 'user') return null
  return messages
}

function rulesReply(question) {
  const local = answerQuestion(question)
  return { text: local.text, lead: !!local.lead, need: local.need || null, source: 'rules' }
}

async function readPayload(req) {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string' && req.body.trim()) return JSON.parse(req.body)
  return JSON.parse(await readBody(req))
}

function readKey() {
  let key = String(process.env['GEMMA_API_KEY'] || '').trim()
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim()
  }
  if (key.toLowerCase().startsWith('bearer ')) key = key.slice(7).trim()
  return key
}

function messageText(message) {
  const content = message?.content
  if (typeof content === 'string' && content.trim()) return content.trim()
  if (Array.isArray(content)) {
    const text = content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('')
      .trim()
    if (text) return text
  }
  return ''
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function clipDetail(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
}

function retryAfterMs(response) {
  const header = response?.headers?.get?.('retry-after')
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 8000)
  return 0
}

function failureDetail(data, response) {
  const error = data?.error || {}
  const meta = error.metadata || {}
  const parts = [clipDetail(error.message)]
  if (meta.limit_source) parts.push(`limit_source=${clipDetail(meta.limit_source)}`)
  if (meta.provider_name) parts.push(`provider=${clipDetail(meta.provider_name)}`)
  if (meta.provider_code) parts.push(`provider_code=${clipDetail(meta.provider_code)}`)
  return {
    status: error.code || response.status,
    detail: parts.filter(Boolean).join('; ').slice(0, 240),
  }
}

async function askOpenRouter(key, messages) {
  const response = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
      'HTTP-Referer': 'https://schultz-storage.apps.grok.bot',
      'X-Title': 'Schultz Storage',
    },
    body: JSON.stringify({
      model: OPENROUTER_MODEL,
      temperature: 0.4,
      max_tokens: 700,
      reasoning: { effort: 'none', exclude: true },
      messages: [{ role: 'system', content: systemPrompt }, ...messages.map((message) => ({ role: message.role, content: message.text }))],
    }),
    signal: AbortSignal.timeout(20000),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data?.error) {
    const failure = failureDetail(data, response)
    console.error(`OpenRouter request failed with status ${failure.status}${failure.detail ? `: ${failure.detail}` : ''}`)
    return { text: '', status: failure.status, detail: failure.detail, retryAfterMs: retryAfterMs(response) }
  }
  return { text: messageText(data?.choices?.[0]?.message), status: response.status }
}

async function askOpenRouterWithRetry(key, messages) {
  let result = await askOpenRouter(key, messages)
  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt += 1) {
    if (result.text || !RETRY_STATUSES.has(Number(result.status))) return result
    await sleep(result.retryAfterMs || RETRY_DELAYS_MS[attempt])
    result = await askOpenRouter(key, messages)
  }
  return result
}

export async function handleAssistant(req, res) {
  if (req.method !== 'POST') {
    json(res, 405, { error: 'Use POST.' })
    return
  }
  if (!allow(clientIp(req))) {
    json(res, 429, { error: 'Too many questions. Call 281-415-6398 or try again shortly.' })
    return
  }

  let payload
  try {
    payload = await readPayload(req)
  } catch (error) {
    json(res, error.status || 400, { error: 'Send a short question.' })
    return
  }

  const messages = cleanMessages(payload?.messages)
  if (!messages) {
    json(res, 400, { error: 'Send a short question.' })
    return
  }

  const question = messages.at(-1).text
  const fallback = rulesReply(question)
  const key = readKey()
  let reply = { ...fallback, reason: 'missing-key' }
  if (key) {
    try {
      const result = await askOpenRouterWithRetry(key, messages)
      reply = result.text
        ? { text: result.text, lead: fallback.lead, need: fallback.need, source: 'gemma', model: OPENROUTER_MODEL }
        : {
            ...fallback,
            reason: result.detail
              ? `upstream-${result.status || 'empty'}: ${result.detail}`
              : `upstream-${result.status || 'empty'}`,
          }
    } catch {
      console.error('OpenRouter request failed')
      reply = { ...fallback, reason: 'upstream-error' }
    }
  }
  try {
    await saveChat(question, reply.text, reply.source)
  } catch {
    console.error('Could not save chat message')
  }
  json(res, 200, reply)
}
