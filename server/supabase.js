import { createClient } from '@supabase/supabase-js'
import { getConfig } from './config.js'
import { HttpError } from './http.js'

const DB_ERRORS = {
  reservation_not_found: [404, 'Reservation not found. Refresh and try again.'],
  unit_not_found: [404, 'Unit not found. Refresh and try again.'],
  rental_not_found: [404, 'Rental not found. Refresh and try again.'],
  customer_not_found: [404, 'Customer not found. Refresh and try again.'],
  invalid_status: [409, 'That action is not available for this item’s current status. Refresh and try again.'],
  unit_required: [400, 'Choose a unit first.'],
  unit_not_available: [409, 'That unit was just reserved or is no longer available. Choose another unit.'],
  unit_already_rented: [409, 'This unit already has an active rental. End that rental first.'],
  completed_cannot_cancel: [409, 'Completed reservations cannot be canceled. End the active rental instead.'],
  rate_required: [400, 'Enter the agreed monthly rent before converting to a rental.'],
  invalid_rate: [400, 'The monthly rent cannot be negative.'],
  invalid_unit_status: [400, 'Choose Available or Maintenance for the unit.'],
  invalid_enrollment_token: [400, 'This setup link is invalid, used, or expired. Ask Integra for a new one.'],
  username_taken: [409, 'That username is already in use. Choose another.'],
  invalid_username: [400, 'Choose a username with 3–32 lowercase letters, numbers, dots, dashes or underscores.'],
  owner_already_provisioned: [409, 'An owner account is already provisioned.'],
  invalid_email: [400, 'Enter a valid owner email address.'],
  admin_not_found: [404, 'The owner account was not found. Run the provisioning script again.'],
}

export function mapDbError(error, fallback = 'Something went wrong on our side. Try again.') {
  if (!error) return null
  const message = String(error.message || '')
  for (const token of Object.keys(DB_ERRORS)) {
    if (message.includes(token)) {
      const [status, friendly] = DB_ERRORS[token]
      return new HttpError(status, token, friendly)
    }
  }
  if (error.code === '23505' || error.code === '23514' || error.code === '23503' || error.code === '23502') {
    return new HttpError(409, 'conflict', 'That change conflicts with an existing record. Refresh and check the values.')
  }
  return new HttpError(500, 'server_error', fallback)
}

export function dbError(error, context = 'db') {
  if (error) console.error(`[${context}]`, error.code || '', error.message || String(error))
}

export async function rpc(service, fn, args, context = fn) {
  const { data, error } = await service.rpc(fn, args)
  if (error) {
    dbError(error, context)
    throw mapDbError(error)
  }
  return data
}

export async function maybeSingle(query, context = 'query') {
  const { data, error } = await query.maybeSingle()
  if (error) {
    dbError(error, context)
    throw mapDbError(error)
  }
  return data
}

export async function selectMany(query, context = 'query') {
  const { data, error } = await query
  if (error) {
    dbError(error, context)
    throw mapDbError(error)
  }
  return data || []
}

export function createContext(env = process.env) {
  const config = getConfig(env)
  if (!config.configured) return { config, service: null, anon: null, configured: false }
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  const service = createClient(config.url, config.serviceKey, options)
  const anon = createClient(config.url, config.anonKey, options)
  return { config, service, anon, configured: true }
}

export function createAuthedClient(config, accessToken, refreshToken) {
  const client = createClient(config.url, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  return client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken || '' }).then(({ error }) => {
    if (error) throw new HttpError(401, 'login_expired', 'Your sign-in expired. Start again from the login page.')
    return client
  })
}
