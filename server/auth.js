import {
  HttpError,
  appendSetCookie,
  assertSameOrigin,
  clearCookie,
  clientIpHash,
  getClientIp,
  parseCookies,
  readBody,
  serializeCookie,
  sendJson,
} from './http.js'
import {
  decryptJson,
  encryptJson,
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeUsername,
  passwordProblem,
  randomToken,
  sha256,
} from './crypto.js'
import { enforceLimit, resetLimit } from './rateLimit.js'
import { createAuthedClient, dbError, mapDbError, rpc } from './supabase.js'
import { audit } from './audit.js'
import { passwordResetEmail, sendEmail } from './email.js'
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaCodeSchema,
  parse,
  recoveryCodeSchema,
  resetPasswordSchema,
  setupSchema,
} from './validation.js'

export const SESSION_COOKIE = 'schultz_admin_session'
export const PENDING_COOKIE = 'schultz_admin_pending'
const PENDING_TTL_SECONDS = 15 * 60
const IDLE_MINUTES = 30
const ABS_HOURS = 8

function isSecure(req, config) {
  if (String(req.headers?.['x-forwarded-proto'] || '').includes('https')) return true
  if (config.appOrigin && config.appOrigin.startsWith('https://')) return true
  return false
}

function pendingCookie(req, config, payload) {
  const value = encryptJson({ ...payload, exp: Math.floor(Date.now() / 1000) + PENDING_TTL_SECONDS }, config.sessionSecret)
  return serializeCookie(PENDING_COOKIE, value, { maxAge: PENDING_TTL_SECONDS, secure: isSecure(req, config) })
}

function sessionCookie(req, config, token) {
  return serializeCookie(SESSION_COOKIE, token, { maxAge: ABS_HOURS * 3600, secure: isSecure(req, config) })
}

function readPending(req, config) {
  const raw = parseCookies(req)[PENDING_COOKIE]
  if (!raw) return null
  const payload = decryptJson(raw, config.sessionSecret)
  if (!payload || !payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) return null
  return payload
}

function clearPending(res, req, config) {
  appendSetCookie(res, clearCookie(PENDING_COOKIE, { secure: isSecure(req, config) }))
}

function clearSessionCookie(res, req, config) {
  appendSetCookie(res, clearCookie(SESSION_COOKIE, { secure: isSecure(req, config) }))
}

function requirePending(req, config, message = 'Your sign-in timed out. Start again from the login page.') {
  const pending = readPending(req, config)
  if (!pending) throw new HttpError(401, 'login_expired', message)
  return pending
}

export async function readAdminSession(req, ctx) {
  if (!ctx.configured) return null
  const token = parseCookies(req)[SESSION_COOKIE]
  if (!token) return null
  const { data, error } = await ctx.service.rpc('admin_get_session', { p_token_hash: sha256(token) })
  if (error) {
    dbError(error, 'session')
    throw mapDbError(error)
  }
  if (!data) return null
  return {
    sessionId: data.session_id,
    adminUserId: data.admin_user_id,
    authUserId: data.auth_user_id,
    email: data.email,
    username: data.username,
    displayName: data.display_name,
    mfaEnrolled: Boolean(data.mfa_enrolled),
    expiresAt: data.expires_at,
    idleExpiresAt: data.idle_expires_at,
    idleMinutes: data.idle_minutes || IDLE_MINUTES,
    tokenHash: sha256(token),
  }
}

export async function requireAdmin(req, ctx) {
  if (!ctx.configured) {
    throw new HttpError(503, 'not_configured', 'The admin backend is not connected to Supabase yet. Follow docs/SETUP.md to connect the free project.')
  }
  const session = await readAdminSession(req, ctx)
  if (!session) throw new HttpError(401, 'session_expired', 'Your session ended. Sign in again to continue.')
  return session
}

async function verifiedTotpFactors(ctx, authUserId) {
  const { data, error } = await ctx.service.auth.admin.mfa.listFactors({ userId: authUserId })
  if (error) {
    dbError(error, 'mfa-list')
    throw new HttpError(502, 'auth_unavailable', 'Two-factor authentication is temporarily unavailable. Try again.')
  }
  return (data?.factors || []).filter((f) => f.factor_type === 'totp' && f.status === 'verified')
}

async function issueSession(req, res, ctx, { adminUserId, authUserId, email, username, displayName }) {
  const token = randomToken(32)
  const tokenHash = sha256(token)
  const { config, service } = ctx
  const created = await rpc(service, 'admin_create_session', {
    p_admin_user_id: adminUserId,
    p_token_hash: tokenHash,
    p_idle_minutes: IDLE_MINUTES,
    p_abs_hours: ABS_HOURS,
    p_ip_hash: clientIpHash(req, config.sessionSecret),
    p_user_agent: String(req.headers?.['user-agent'] || '').slice(0, 300),
  })
  appendSetCookie(res, sessionCookie(req, config, token))
  clearPending(res, req, config)
  await audit(service, { adminUserId }, 'auth.login', 'admin_user', adminUserId)
  return {
    user: { id: adminUserId, username, email, displayName, mfaEnrolled: true, idleMinutes: IDLE_MINUTES },
    expiresAt: created.expires_at,
    idleExpiresAt: created.idle_expires_at,
  }
}

async function lookupAdminByUsername(service, username) {
  const { data, error } = await service
    .from('admin_usernames')
    .select('username, admin_users ( id, auth_user_id, email, display_name, is_active, mfa_enrolled )')
    .eq('username', username)
    .maybeSingle()
  if (error) {
    dbError(error, 'username-lookup')
    throw new HttpError(503, 'auth_unavailable', 'Sign-in is temporarily unavailable. Try again in a moment.')
  }
  if (!data?.admin_users) return null
  return { username: data.username, ...data.admin_users }
}

async function handleLogin(req, res, ctx) {
  const body = parse(loginSchema, await readBody(req))
  const username = normalizeUsername(body.username)
  const { service, anon, config } = ctx
  const ipHash = clientIpHash(req, config.sessionSecret)
  const userKey = sha256(username)

  await enforceLimit(service, ipHash, 'login_ip', { limit: 25, windowSeconds: 900, lockSeconds: 900 })
  await enforceLimit(service, userKey, 'login_user', { limit: 5, windowSeconds: 900, lockSeconds: 900 })

  const admin = await lookupAdminByUsername(service, username)
  if (!admin || !admin.is_active || !admin.auth_user_id) {
    // Comparable work for unknown usernames; always the same generic response.
    try {
      await anon.auth.signInWithPassword({ email: `unknown-${randomToken(8)}@invalid.example`, password: body.password })
    } catch {
      // Ignore.
    }
    throw new HttpError(401, 'invalid_credentials', 'That username or password is not correct.')
  }

  const { data, error } = await anon.auth.signInWithPassword({ email: admin.email, password: body.password })
  if (error || !data?.session || data.user?.id !== admin.auth_user_id) {
    throw new HttpError(401, 'invalid_credentials', 'That username or password is not correct.')
  }

  await resetLimit(service, userKey, 'login_user')
  const pending = {
    adminUserId: admin.id,
    authUserId: admin.auth_user_id,
    email: admin.email,
    username: admin.username,
    displayName: admin.display_name || 'Owner',
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    mode: 'login',
  }
  appendSetCookie(res, pendingCookie(req, config, pending))

  const factors = await verifiedTotpFactors(ctx, admin.auth_user_id)
  await audit(service, 'system', 'auth.password_verified', 'admin_user', admin.id, { mfa: factors.length > 0 })
  if (factors.length > 0) {
    sendJson(res, 200, { status: 'mfa_required', factorId: factors[0].id })
  } else {
    sendJson(res, 200, { status: 'mfa_setup_required' })
  }
}

async function handleMfaEnroll(req, res, ctx) {
  const pending = requirePending(req, ctx.config)
  const { service, config } = ctx
  const ipHash = clientIpHash(req, config.sessionSecret)
  await enforceLimit(service, ipHash, 'mfa_enroll_ip', { limit: 15, windowSeconds: 900, lockSeconds: 900 })

  const factors = await verifiedTotpFactors(ctx, pending.authUserId)
  if (factors.length > 0 && pending.mode !== 'recovery') {
    throw new HttpError(409, 'mfa_already_enrolled', 'An authenticator is already set up. Enter its code instead.')
  }

  // Remove abandoned unverified enrollments so retries do not pile up factors.
  const { data: listed } = await service.auth.admin.mfa.listFactors({ userId: pending.authUserId })
  for (const factor of listed?.factors || []) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      await service.auth.admin.mfa.deleteFactor({ userId: pending.authUserId, id: factor.id })
    }
  }

  const authed = await createAuthedClient(config, pending.accessToken, pending.refreshToken)
  const { data, error } = await authed.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: `Schultz Admin ${randomToken(3)}`,
  })
  if (error || !data?.id || !data?.totp) {
    dbError(error, 'mfa-enroll')
    throw new HttpError(502, 'auth_unavailable', 'We could not start authenticator setup. Try again.')
  }
  await audit(service, { adminUserId: pending.adminUserId }, 'auth.mfa_enrollment_started', 'admin_user', pending.adminUserId)
  sendJson(res, 200, { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret })
}

async function handleMfaVerify(req, res, ctx) {
  const pending = requirePending(req, ctx.config)
  const body = parse(mfaCodeSchema, await readBody(req))
  const { service, config } = ctx
  const ipHash = clientIpHash(req, config.sessionSecret)
  const userKey = pending.adminUserId

  await enforceLimit(service, ipHash, 'mfa_ip', { limit: 20, windowSeconds: 900, lockSeconds: 900 })
  await enforceLimit(service, userKey, 'mfa_user', { limit: 8, windowSeconds: 900, lockSeconds: 900 })

  const authed = await createAuthedClient(config, pending.accessToken, pending.refreshToken)
  const { data, error } = await authed.auth.mfa.challengeAndVerify({ factorId: body.factorId, code: body.code })
  if (error || !data) {
    throw new HttpError(401, 'invalid_code', 'That code didn’t work. Check your authenticator and try again.')
  }
  await resetLimit(service, userKey, 'mfa_user')

  const { data: admin, error: adminError } = await service
    .from('admin_users')
    .select('id, email, display_name, is_active, mfa_enrolled')
    .eq('id', pending.adminUserId)
    .maybeSingle()
  if (adminError) {
    dbError(adminError, 'mfa-admin')
    throw new HttpError(503, 'auth_unavailable', 'Sign-in is temporarily unavailable. Try again.')
  }
  if (!admin || !admin.is_active) throw new HttpError(401, 'login_expired', 'This account is not active.')

  let recoveryCodes = null
  if (pending.mode === 'setup' || !admin.mfa_enrolled) {
    const generated = generateRecoveryCodes(config.sessionSecret)
    await rpc(service, 'admin_replace_recovery_codes', { p_admin_user_id: admin.id, p_code_hashes: generated.hashes })
    recoveryCodes = generated.codes
    await rpc(service, 'admin_set_mfa_enrolled', { p_admin_user_id: admin.id, p_enrolled: true })
  }

  const username = pending.username || (await service.from('admin_usernames').select('username').eq('admin_user_id', admin.id).maybeSingle()).data?.username
  const session = await issueSession(req, res, ctx, {
    adminUserId: admin.id,
    authUserId: pending.authUserId,
    email: admin.email,
    username: username || 'owner',
    displayName: admin.display_name || 'Owner',
  })
  sendJson(res, 200, { status: 'authenticated', ...session, recoveryCodes })
}

async function handleRecoveryUse(req, res, ctx) {
  const pending = requirePending(req, ctx.config)
  const body = parse(recoveryCodeSchema, await readBody(req))
  const { service, config } = ctx
  const ipHash = clientIpHash(req, config.sessionSecret)

  await enforceLimit(service, ipHash, 'recovery_ip', { limit: 12, windowSeconds: 900, lockSeconds: 900 })
  await enforceLimit(service, pending.adminUserId, 'recovery_user', { limit: 5, windowSeconds: 900, lockSeconds: 900 })

  const ok = await rpc(service, 'admin_consume_recovery_code', {
    p_admin_user_id: pending.adminUserId,
    p_code_hash: hashRecoveryCode(body.code, config.sessionSecret),
  })
  if (!ok) throw new HttpError(401, 'invalid_recovery_code', 'That recovery code didn’t work, or it was already used.')

  const { data: listed } = await service.auth.admin.mfa.listFactors({ userId: pending.authUserId })
  for (const factor of listed?.factors || []) {
    if (factor.factor_type === 'totp' && factor.status === 'verified') {
      await service.auth.admin.mfa.deleteFactor({ userId: pending.authUserId, id: factor.id })
    }
  }
  await rpc(service, 'admin_set_mfa_enrolled', { p_admin_user_id: pending.adminUserId, p_enrolled: false })
  await audit(service, { adminUserId: pending.adminUserId }, 'auth.recovery_code_used', 'admin_user', pending.adminUserId)

  appendSetCookie(res, pendingCookie(req, config, { ...pending, mode: 'setup' }))
  sendJson(res, 200, { status: 'mfa_setup_required' })
}

async function handleSetup(req, res, ctx) {
  const body = parse(setupSchema, await readBody(req))
  const { service, anon, config } = ctx
  const ipHash = clientIpHash(req, config.sessionSecret)
  const tokenHash = sha256(body.token)

  await enforceLimit(service, ipHash, 'setup_ip', { limit: 10, windowSeconds: 900, lockSeconds: 900 })
  await enforceLimit(service, sha256(body.token), 'setup_token', { limit: 5, windowSeconds: 900, lockSeconds: 900 })

  const weak = passwordProblem(body.password)
  if (weak) throw new HttpError(400, 'weak_password', weak)

  const consumed = await rpc(service, 'admin_consume_enrollment_token', {
    p_token_hash: tokenHash,
    p_username: normalizeUsername(body.username),
  })

  const { data: created, error: createError } = await service.auth.admin.createUser({
    email: consumed.email,
    password: body.password,
    email_confirm: true,
  })
  if (createError || !created?.user?.id) {
    dbError(createError, 'setup-create-user')
    await audit(service, 'system', 'auth.setup_failed', 'admin_user', consumed.admin_user_id)
    throw new HttpError(409, 'setup_conflict', 'Setup could not be completed. Ask Integra to reissue the setup link.')
  }

  try {
    await rpc(service, 'admin_link_auth_user', { p_admin_user_id: consumed.admin_user_id, p_auth_user_id: created.user.id })
  } catch (error) {
    await service.auth.admin.deleteUser(created.user.id).catch(() => {})
    throw error
  }

  const { data: signedIn, error: signInError } = await anon.auth.signInWithPassword({ email: consumed.email, password: body.password })
  if (signInError || !signedIn?.session) {
    dbError(signInError, 'setup-signin')
    throw new HttpError(503, 'auth_unavailable', 'Your account was created, but sign-in failed. Go to the login page and sign in.')
  }

  appendSetCookie(
    res,
    pendingCookie(req, config, {
      adminUserId: consumed.admin_user_id,
      authUserId: created.user.id,
      email: consumed.email,
      username: consumed.username,
      displayName: consumed.display_name || 'Owner',
      accessToken: signedIn.session.access_token,
      refreshToken: signedIn.session.refresh_token,
      mode: 'setup',
    }),
  )
  await audit(service, { adminUserId: consumed.admin_user_id }, 'auth.setup_completed', 'admin_user', consumed.admin_user_id)
  sendJson(res, 200, { status: 'mfa_setup_required' })
}

async function handleForgotPassword(req, res, ctx, url) {
  const body = parse(forgotPasswordSchema, await readBody(req))
  const { service, config } = ctx
  const ipHash = clientIpHash(req, config.sessionSecret)

  await enforceLimit(service, ipHash, 'forgot_ip', { limit: 10, windowSeconds: 900, lockSeconds: 900 })
  await enforceLimit(service, sha256(body.email), 'forgot_email', { limit: 3, windowSeconds: 900, lockSeconds: 900 })

  const generic = { ok: true, message: 'If that email belongs to the owner account, a reset link is on its way.' }
  const { data: admin, error } = await service
    .from('admin_users')
    .select('id, auth_user_id, is_active')
    .eq('email', body.email)
    .maybeSingle()
  if (error) {
    dbError(error, 'forgot-password')
    sendJson(res, 200, generic)
    return
  }
  if (!admin?.is_active || !admin.auth_user_id) {
    sendJson(res, 200, generic)
    return
  }

  const origin = config.appOrigin || url.origin
  const { data: link, error: linkError } = await service.auth.admin.generateLink({
    type: 'recovery',
    email: body.email,
    options: { redirectTo: `${origin}/admin/reset-password` },
  })
  if (linkError || !link?.properties?.hashed_token) {
    dbError(linkError, 'forgot-password-link')
    sendJson(res, 200, generic)
    return
  }
  const resetUrl = `${origin}/admin/reset-password?token_hash=${encodeURIComponent(link.properties.hashed_token)}`
  const mail = passwordResetEmail(resetUrl)
  const result = await sendEmail(config, { to: body.email, ...mail })
  if (!result.sent) console.warn('[email] password reset email was not sent:', result.reason)
  await audit(service, 'system', 'auth.password_reset_requested', 'admin_user', admin.id)
  sendJson(res, 200, generic)
}

async function handleResetPassword(req, res, ctx) {
  const body = parse(resetPasswordSchema, await readBody(req))
  const { service, anon, config } = ctx
  const ipHash = clientIpHash(req, config.sessionSecret)
  await enforceLimit(service, ipHash, 'reset_ip', { limit: 15, windowSeconds: 900, lockSeconds: 900 })

  const weak = passwordProblem(body.password)
  if (weak) throw new HttpError(400, 'weak_password', weak)

  const { data, error } = await anon.auth.verifyOtp({ type: 'recovery', token_hash: body.tokenHash })
  if (error || !data?.user?.id) throw new HttpError(400, 'invalid_reset_link', 'This reset link is invalid or has expired. Request a new one.')

  const { error: updateError } = await service.auth.admin.updateUserById(data.user.id, { password: body.password })
  if (updateError) {
    dbError(updateError, 'reset-password-update')
    throw new HttpError(503, 'auth_unavailable', 'We could not update the password right now. Try again.')
  }
  const { data: admin } = await service.from('admin_users').select('id').eq('auth_user_id', data.user.id).maybeSingle()
  if (admin) {
    await rpc(service, 'admin_revoke_all_sessions', { p_admin_user_id: admin.id, p_except_token_hash: null })
    await audit(service, 'system', 'auth.password_reset', 'admin_user', admin.id)
  }
  sendJson(res, 200, { ok: true, message: 'Your password was updated. Sign in with the new password.' })
}

async function handleChangePassword(req, res, ctx) {
  const session = await requireAdmin(req, ctx)
  const body = parse(changePasswordSchema, await readBody(req))
  const { service, anon, config } = ctx
  const ipHash = clientIpHash(req, config.sessionSecret)
  await enforceLimit(service, ipHash, 'change_password_ip', { limit: 10, windowSeconds: 900, lockSeconds: 900 })

  const weak = passwordProblem(body.newPassword)
  if (weak) throw new HttpError(400, 'weak_password', weak)
  if (body.currentPassword === body.newPassword) throw new HttpError(400, 'same_password', 'Choose a password that is different from your current one.')

  const { error: verifyError } = await anon.auth.signInWithPassword({ email: session.email, password: body.currentPassword })
  if (verifyError) throw new HttpError(400, 'invalid_current_password', 'Your current password is not correct.')

  const { error: updateError } = await service.auth.admin.updateUserById(session.authUserId, { password: body.newPassword })
  if (updateError) {
    dbError(updateError, 'change-password')
    throw new HttpError(503, 'auth_unavailable', 'We could not update the password right now. Try again.')
  }
  await rpc(service, 'admin_revoke_all_sessions', { p_admin_user_id: session.adminUserId, p_except_token_hash: null })
  await audit(service, session, 'auth.password_changed', 'admin_user', session.adminUserId)
  clearSessionCookie(res, req, config)
  sendJson(res, 200, { ok: true, signedOut: true, message: 'Password changed. Sign in again with your new password.' })
}

async function handleRegenerateRecoveryCodes(req, res, ctx) {
  const session = await requireAdmin(req, ctx)
  const generated = generateRecoveryCodes(ctx.config.sessionSecret)
  await rpc(ctx.service, 'admin_replace_recovery_codes', { p_admin_user_id: session.adminUserId, p_code_hashes: generated.hashes })
  await audit(ctx.service, session, 'auth.recovery_codes_regenerated', 'admin_user', session.adminUserId)
  sendJson(res, 200, { recoveryCodes: generated.codes })
}

async function handleSignOutAll(req, res, ctx) {
  const session = await requireAdmin(req, ctx)
  const count = await rpc(ctx.service, 'admin_revoke_all_sessions', {
    p_admin_user_id: session.adminUserId,
    p_except_token_hash: null,
  })
  await audit(ctx.service, session, 'auth.signed_out_all_devices', 'admin_user', session.adminUserId, { revoked: count })
  clearSessionCookie(res, req, ctx.config)
  sendJson(res, 200, { ok: true, message: 'Signed out on all devices.' })
}

async function handleLogout(req, res, ctx) {
  const cookies = parseCookies(req)
  const token = cookies[SESSION_COOKIE]
  if (token) {
    try {
      const { data } = await ctx.service.rpc('admin_get_session', { p_token_hash: sha256(token) })
      await rpc(ctx.service, 'admin_revoke_session', { p_token_hash: sha256(token) })
      if (data) await audit(ctx.service, { adminUserId: data.admin_user_id }, 'auth.logout', 'admin_user', data.admin_user_id)
    } catch (error) {
      dbError(error, 'logout')
    }
  }
  clearSessionCookie(res, req, ctx.config)
  clearPending(res, req, ctx.config)
  sendJson(res, 200, { ok: true })
}

export async function handleAuth(req, res, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '')
  const method = req.method

  if (path === '/api/auth/config' && method === 'GET') {
    sendJson(res, 200, {
      configured: ctx.config.configured,
      supabaseConfigured: ctx.config.supabaseConfigured,
      sessionSecretValid: ctx.config.sessionSecretValid,
    })
    return true
  }

  if (!ctx.configured) {
    throw new HttpError(503, 'not_configured', 'The admin backend is not connected to Supabase yet. See docs/SETUP.md to connect the free project.')
  }

  if (method === 'GET' && path === '/api/auth/session') {
    const session = await readAdminSession(req, ctx)
    if (!session) throw new HttpError(401, 'not_authenticated', 'Sign in to continue.')
    sendJson(res, 200, {
      user: {
        id: session.adminUserId,
        username: session.username,
        email: session.email,
        displayName: session.displayName,
        mfaEnrolled: session.mfaEnrolled,
        idleMinutes: session.idleMinutes,
      },
      expiresAt: session.expiresAt,
      idleExpiresAt: session.idleExpiresAt,
      idleMinutes: session.idleMinutes,
    })
    return true
  }

  if (method === 'GET' && path === '/api/auth/pending') {
    const pending = readPending(req, ctx.config)
    if (!pending) {
      sendJson(res, 200, { status: 'none' })
      return true
    }
    if (pending.mode === 'setup') {
      sendJson(res, 200, { status: 'mfa_setup_required', username: pending.username })
      return true
    }
    const factors = await verifiedTotpFactors(ctx, pending.authUserId)
    sendJson(res, 200, {
      status: factors.length ? 'mfa_required' : 'mfa_setup_required',
      factorId: factors[0]?.id,
      username: pending.username,
    })
    return true
  }

  if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Method not allowed.')
  assertSameOrigin(req, ctx.config)

  switch (path) {
    case '/api/auth/login':
      await handleLogin(req, res, ctx)
      return true
    case '/api/auth/setup':
      await handleSetup(req, res, ctx)
      return true
    case '/api/auth/mfa/enroll':
      await handleMfaEnroll(req, res, ctx)
      return true
    case '/api/auth/mfa/verify':
      await handleMfaVerify(req, res, ctx)
      return true
    case '/api/auth/recovery/use':
      await handleRecoveryUse(req, res, ctx)
      return true
    case '/api/auth/logout':
      await handleLogout(req, res, ctx)
      return true
    case '/api/auth/forgot-password':
      await handleForgotPassword(req, res, ctx, url)
      return true
    case '/api/auth/reset-password':
      await handleResetPassword(req, res, ctx)
      return true
    case '/api/auth/password':
      await handleChangePassword(req, res, ctx)
      return true
    case '/api/auth/recovery-codes/regenerate':
      await handleRegenerateRecoveryCodes(req, res, ctx)
      return true
    case '/api/auth/signout-all':
      await handleSignOutAll(req, res, ctx)
      return true
    default:
      return false
  }
}
