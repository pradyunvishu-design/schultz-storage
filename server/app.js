import { HttpError, requestUrl, sendJson } from './http.js'
import { createContext } from './supabase.js'
import { route } from './router.js'

/*
 * Single Node request handler shared by Vercel's catch-all function
 * (api/[...path].js) and the local Vite dev/preview middleware.
 */
export async function handleRequest(req, res, env = process.env) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  try {
    const url = requestUrl(req)
    const ctx = createContext(env)
    await route(req, res, ctx, url)
  } catch (error) {
    if (res.headersSent) {
      if (!res.writableEnded) res.end()
      return
    }
    if (error instanceof HttpError) {
      const headers = {}
      if (error.extra?.retryAfter) headers['Retry-After'] = String(error.extra.retryAfter)
      const payload = { error: error.code, message: error.message, ...(error.extra || {}) }
      if (error.status === 405) headers.Allow = 'GET, POST, PATCH, DELETE'
      sendJson(res, error.status, payload, headers)
      return
    }
    console.error('[api] unexpected error:', error?.message || String(error))
    sendJson(res, 500, { error: 'server_error', message: 'Something went wrong on our side. Try again.' })
  }
}

export default handleRequest
