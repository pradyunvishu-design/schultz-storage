/*
 * Server configuration. Only non-secret public values may use a VITE_ prefix.
 * The Supabase service-role key is read from SUPABASE_SERVICE_ROLE_KEY only.
 */
export function getConfig(env = process.env) {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '')
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  const anonKey = (env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim()
  const sessionSecret = (env.ADMIN_SESSION_SECRET || '').trim()
  const appOrigin = (env.APP_ORIGIN || '').trim().replace(/\/+$/, '')

  return {
    url,
    serviceKey,
    anonKey,
    sessionSecret,
    appOrigin,
    resendKey: (env.RESEND_API_KEY || '').trim(),
    emailFrom: (env.RESEND_FROM || 'Schultz Storage <onboarding@resend.dev>').trim(),
    configured: Boolean(url && serviceKey && anonKey && sessionSecret.length >= 32),
    supabaseConfigured: Boolean(url && serviceKey && anonKey),
    sessionSecretValid: sessionSecret.length >= 32,
  }
}

export function publicClientConfig(env = process.env) {
  const { url, anonKey, configured } = getConfig(env)
  return { url, anonKey, configured }
}
