import { HttpError } from './http.js'

export async function enforceLimit(service, key, action, { limit, windowSeconds, lockSeconds = 900 }) {
  const { data, error } = await service.rpc('auth_rate_limit_hit', {
    p_key: key,
    p_action: action,
    p_limit: limit,
    p_window_seconds: windowSeconds,
    p_lock_seconds: lockSeconds,
  })
  if (error) {
    console.error('[rate-limit]', error.code || '', error.message || String(error))
    throw new HttpError(503, 'rate_limit_unavailable', 'We could not verify requests right now. Try again in a moment.')
  }
  if (!data?.allowed) {
    const seconds = Math.max(1, Number(data?.retry_after) || lockSeconds)
    const minutes = Math.ceil(seconds / 60)
    throw new HttpError(429, 'rate_limited', `Too many attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`, { retryAfter: seconds })
  }
  return data
}

export async function resetLimit(service, key, action) {
  try {
    await service.rpc('auth_rate_limit_reset', { p_key: key, p_action: action })
  } catch {
    // Resetting counters is best effort and must never block a valid sign-in.
  }
}
