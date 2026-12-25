import { HttpError, sendJson } from './http.js'
import { handleAuth } from './auth.js'
import { handlePublic } from './public.js'
import { handleAdmin } from './admin.js'

const RETIRED = {
  '/api/leads': 'This old form endpoint has been retired. Use POST /api/public/reservations instead.',
  '/api/assistant': 'The old assistant endpoint has been retired. Answers are now served from the live catalog in the browser.',
  '/api/admin': 'The shared office sign-in code has been retired. Use the secure owner login at /admin/login.',
  '/api/inbox': 'The old inbox token endpoint has been retired. Use the owner dashboard at /admin/reservations.',
}

export async function route(req, res, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '') || '/'

  if (path === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      configured: ctx.config.configured,
      supabaseConfigured: ctx.config.supabaseConfigured,
      sessionSecretValid: ctx.config.sessionSecretValid,
      time: new Date().toISOString(),
    })
    return
  }

  if (Object.prototype.hasOwnProperty.call(RETIRED, path)) {
    throw new HttpError(410, 'endpoint_retired', RETIRED[path])
  }

  if (path === '/api/auth' || path.startsWith('/api/auth/')) {
    if (await handleAuth(req, res, ctx, url)) return
    throw new HttpError(404, 'not_found', 'That auth endpoint does not exist.')
  }

  if (path.startsWith('/api/public/')) {
    if (await handlePublic(req, res, ctx, url)) return
    throw new HttpError(404, 'not_found', 'That public endpoint does not exist.')
  }

  if (path.startsWith('/api/admin/')) {
    if (await handleAdmin(req, res, ctx, url)) return
    throw new HttpError(404, 'not_found', 'That admin endpoint does not exist.')
  }

  throw new HttpError(404, 'not_found', 'That API endpoint does not exist.')
}
