import { HttpError, assertSameOrigin, readBody, sendJson, sendText } from './http.js'
import { escapeLike, normalizeEmail, normalizePhone } from './crypto.js'
import { enforceLimit } from './rateLimit.js'
import { audit } from './audit.js'
import { dbError, mapDbError, maybeSingle, rpc, selectMany } from './supabase.js'
import { requireAdmin } from './auth.js'
import {
  customerCreateSchema,
  customerPatchSchema,
  notificationsReadSchema,
  parse,
  paymentSchema,
  rentalEndSchema,
  reservationApproveSchema,
  reservationAssignSchema,
  reservationCancelSchema,
  reservationConvertSchema,
  reservationCreateSchema,
  reservationPatchSchema,
  settingsPatchSchema,
  unitImportSchema,
  unitPatchSchema,
  unitStatusSchema,
  unitSchema,
  unitTypePricingSchema,
} from './validation.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WEBSITE_SOURCES = new Set(['website', 'hero', 'footer', 'commercial', 'unit', 'unit-card', 'general', 'assistant', 'explore', 'contact'])
const RESERVATION_SELECT =
  '*, customers!reservations_customer_id_fkey(id,full_name,email,phone), storage_units!reservations_assigned_unit_id_fkey(id,unit_number,exact_size,status,monthly_price_cents), unit_types!reservations_requested_unit_type_id_fkey(id,name,dims)'
const RENTAL_SELECT =
  '*, customers!rentals_customer_id_fkey(id,full_name,email,phone), storage_units!rentals_unit_id_fkey(id,unit_number,category_id,unit_type_id,exact_size,status,monthly_price_cents)'

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value)
}

function numOrNull(value) {
  return value == null || value === '' ? null : Number(value)
}

async function exec(promise, context) {
  const { data, error } = await promise
  if (error) {
    dbError(error, context)
    throw mapDbError(error)
  }
  return data
}

async function safeRpc(service, fn, args = {}, context = fn) {
  try {
    return await rpc(service, fn, args, context)
  } catch (error) {
    console.error(`[maintenance:${context}]`, error.message || String(error))
    return null
  }
}

async function runMaintenance(service) {
  await safeRpc(service, 'admin_expire_holds')
  await safeRpc(service, 'admin_generate_alerts')
}

// ---------------------------------------------------------------------------
// Serializers
// ---------------------------------------------------------------------------
function mapUnit(row, extra = {}) {
  return {
    id: row.id,
    unitNumber: row.unit_number,
    categoryId: row.category_id,
    unitTypeId: row.unit_type_id,
    exactSize: row.exact_size,
    widthFt: numOrNull(row.width_ft),
    depthFt: numOrNull(row.depth_ft),
    monthlyPriceCents: row.monthly_price_cents,
    status: row.status,
    notes: row.notes,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...extra,
  }
}

function mapReservation(row, waitlistByReservation = {}) {
  const customer = row.customers || {}
  const unit = row.storage_units
  const type = row.unit_types
  return {
    id: row.id,
    reference: row.reference,
    customerId: row.customer_id,
    kind: row.kind,
    requestedCategoryId: row.requested_category_id,
    requestedUnitTypeId: row.requested_unit_type_id,
    requestedTypeName: type ? `${type.name}, ${type.dims}` : null,
    requestedSize: row.requested_size,
    preferredMoveInDate: row.preferred_move_in_date,
    message: row.message,
    status: row.status,
    assignedUnitId: row.assigned_unit_id,
    holdExpiresAt: row.hold_expires_at,
    source: row.source,
    adminNotes: row.admin_notes,
    cancellationReason: row.cancellation_reason,
    completedAt: row.completed_at,
    canceledAt: row.canceled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customer: { id: customer.id || row.customer_id, fullName: customer.full_name || 'Unknown customer', email: customer.email || null, phone: customer.phone || null },
    assignedUnit: unit
      ? { id: unit.id, unitNumber: unit.unit_number, exactSize: unit.exact_size, status: unit.status, monthlyPriceCents: unit.monthly_price_cents }
      : null,
    waitlistEntry: waitlistByReservation[row.id] || null,
  }
}

function mapRental(row) {
  const customer = row.customers || {}
  const unit = row.storage_units || {}
  return {
    id: row.id,
    customerId: row.customer_id,
    unitId: row.unit_id,
    reservationId: row.reservation_id,
    moveInDate: row.move_in_date,
    moveOutDate: row.move_out_date,
    monthlyRateCents: row.monthly_rate_cents,
    status: row.status,
    notes: row.notes,
    endedAt: row.ended_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customer: { id: customer.id || row.customer_id, fullName: customer.full_name || 'Unknown customer', email: customer.email || null, phone: customer.phone || null },
    unit: unit.id
      ? { id: unit.id, unitNumber: unit.unit_number, categoryId: unit.category_id, unitTypeId: unit.unit_type_id, exactSize: unit.exact_size, status: unit.status, monthlyPriceCents: unit.monthly_price_cents }
      : null,
    payments: (row.payments || []).map(mapPayment),
  }
}

function mapPayment(row) {
  return {
    id: row.id,
    rentalId: row.rental_id,
    amountCents: row.amount_cents,
    paidOn: row.paid_on,
    method: row.method,
    reference: row.reference,
    status: row.status,
    verifiedAt: row.verified_at,
    voidedAt: row.voided_at,
    createdAt: row.created_at,
  }
}

function mapCustomerBasic(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    notes: row.notes,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapSettings(row) {
  return {
    businessName: row.business_name,
    street: row.street,
    cityLine: row.city_line,
    phone: row.phone,
    email: row.email,
    hours: row.hours,
    announcement: row.announcement || '',
    announcementActive: row.announcement_active,
    announcementStartsAt: row.announcement_starts_at,
    announcementEndsAt: row.announcement_ends_at,
    holdDays: row.hold_days,
    lowAvailabilityThreshold: row.low_availability_threshold,
    waitlistEnabled: row.waitlist_enabled,
    publicPricingEnabled: row.public_pricing_enabled,
    notifyNewReservations: row.notify_new_reservations,
    notifyWaitlist: row.notify_waitlist,
    notifyLowAvailability: row.notify_low_availability,
    notifyMoveInReminders: row.notify_move_in_reminders,
    updatedAt: row.updated_at,
  }
}

function mapNotification(row) {
  return { id: row.id, type: row.type, title: row.title, body: row.body, link: row.link, readAt: row.read_at, metadata: row.metadata, createdAt: row.created_at }
}

function mapUnitType(row) {
  return {
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    dims: row.dims,
    widthFt: numOrNull(row.width_ft),
    depthsFt: row.depths_ft || [],
    areaLabel: row.area_label,
    contents: row.contents,
    specs: row.specs || [],
    fit: row.fit,
    photoSrc: row.photo_src,
    photoAlt: row.photo_alt,
    isOpen: row.is_open,
    defaultMonthlyPriceCents: row.default_monthly_price_cents,
    sortOrder: row.sort_order,
    isActive: row.is_active,
  }
}

function buildTypeLookup(types) {
  return new Map(types.map((t) => [t.id, t]))
}

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------
async function loadCatalogBasics(service) {
  const [categories, types] = await Promise.all([
    selectMany(service.from('storage_categories').select('*').order('sort_order'), 'categories'),
    selectMany(service.from('unit_types').select('*').order('sort_order'), 'unit-types'),
  ])
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug, description: c.description, sortOrder: c.sort_order, isActive: c.is_active })),
    unitTypes: types.map(mapUnitType),
  }
}

async function loadSettings(service) {
  const row = await maybeSingle(service.from('business_settings').select('*').eq('id', true), 'settings')
  return row ? mapSettings(row) : null
}

async function loadReservationById(service, id) {
  const row = await maybeSingle(service.from('reservations').select(RESERVATION_SELECT).eq('id', id), 'reservation')
  if (!row) throw new HttpError(404, 'reservation_not_found', 'Reservation not found.')
  let waitlistEntry = null
  if (row.status === 'waitlisted' || row.kind === 'waitlist') {
    const entry = await maybeSingle(service.from('waitlist_entries').select('*').eq('reservation_id', row.id).order('created_at', { ascending: false }).limit(1), 'waitlist-entry')
    if (entry) waitlistEntry = { id: entry.id, status: entry.status, requestedSize: entry.requested_size, desiredDate: entry.desired_date, notes: entry.notes, createdAt: entry.created_at }
  }
  return mapReservation(row, waitlistEntry ? { [row.id]: waitlistEntry } : {})
}

async function loadNotifications(service, { unreadOnly = false, limit = 50 } = {}) {
  let query = service.from('notifications').select('*').order('created_at', { ascending: false }).limit(Math.min(Math.max(limit, 1), 100))
  if (unreadOnly) query = query.is('read_at', null)
  const rows = await selectMany(query, 'notifications')
  const countQuery = await service.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
  if (countQuery.error) dbError(countQuery.error, 'notifications-count')
  return { notifications: rows.map(mapNotification), unreadCount: countQuery.count || 0 }
}

function typeForUnit(types, typeId) {
  return types.find((t) => t.id === typeId)
}

async function validateUnitRefs(service, { categoryId, unitTypeId }) {
  const type = await maybeSingle(service.from('unit_types').select('*').eq('id', unitTypeId), 'unit-type')
  if (!type) throw new HttpError(400, 'invalid_unit_type', 'Choose a valid storage type.')
  if (categoryId && type.category_id !== categoryId) throw new HttpError(400, 'type_category_mismatch', 'That storage type belongs to a different category.')
  return type
}

async function findOrCreateCustomer(service, input) {
  const email = normalizeEmail(input.email)
  const phone = normalizePhone(input.phone)
  const fullName = String(input.fullName || '').trim()
  if (!email && !phone) throw new HttpError(400, 'contact_required', 'Enter an email address or phone number.')

  let existing = null
  if (email) existing = await maybeSingle(service.from('customers').select('*').is('archived_at', null).ilike('email', escapeLike(email)).limit(1), 'customer-match')
  if (!existing && phone) existing = await maybeSingle(service.from('customers').select('*').is('archived_at', null).eq('phone', phone).limit(1), 'customer-match')
  if (existing) {
    const patch = {}
    if (!existing.email && email) patch.email = email
    if (!existing.phone && phone) patch.phone = phone
    if (Object.keys(patch).length) {
      const updated = await exec(service.from('customers').update(patch).eq('id', existing.id).select('*').single(), 'customer-fill')
      return updated
    }
    return existing
  }
  try {
    return await exec(
      service.from('customers').insert({ full_name: fullName, email, phone, notes: input.notes || null }).select('*').single(),
      'customer-create',
    )
  } catch (error) {
    if (error.code === 'conflict' || String(error.message).includes('conflicts')) {
      const retry = email
        ? await maybeSingle(service.from('customers').select('*').is('archived_at', null).ilike('email', escapeLike(email)).limit(1), 'customer-match')
        : phone
          ? await maybeSingle(service.from('customers').select('*').is('archived_at', null).eq('phone', phone).limit(1), 'customer-match')
          : null
      if (retry) return retry
    }
    throw error
  }
}

// ---------------------------------------------------------------------------
// Overview + analytics
// ---------------------------------------------------------------------------
async function handleOverview(service) {
  await runMaintenance(service)
  const today = new Date().toISOString().slice(0, 10)
  const monthStart = `${today.slice(0, 8)}01`
  const [units, types, categories, reservationRows, rentals, payments, recentAudit, upcoming, notificationData, settings] = await Promise.all([
    selectMany(service.from('storage_units').select('*').neq('status', 'archived').is('archived_at', null), 'overview-units'),
    selectMany(service.from('unit_types').select('*').order('sort_order'), 'overview-types'),
    selectMany(service.from('storage_categories').select('*').order('sort_order'), 'overview-categories'),
    selectMany(service.from('reservations').select(RESERVATION_SELECT).order('created_at', { ascending: false }).limit(8), 'overview-reservations'),
    selectMany(service.from('rentals').select('id, status, unit_id, monthly_rate_cents').eq('status', 'active'), 'overview-rentals'),
    selectMany(service.from('payments').select('amount_cents, paid_on, status').eq('status', 'verified'), 'overview-payments'),
    selectMany(service.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(6), 'overview-audit'),
    selectMany(service.from('reservations').select(RESERVATION_SELECT).eq('status', 'confirmed').not('preferred_move_in_date', 'is', null).gte('preferred_move_in_date', today).order('preferred_move_in_date').limit(5), 'overview-moveins'),
    loadNotifications(service, { limit: 5 }),
    loadSettings(service),
  ])

  const pendingCount = (await service.from('reservations').select('id', { count: 'exact', head: true }).eq('status', 'pending')).count || 0
  const waitlistedCount = (await service.from('reservations').select('id', { count: 'exact', head: true }).eq('status', 'waitlisted')).count || 0
  const totalUnits = units.length
  const countStatus = (s) => units.filter((u) => u.status === s).length
  const stats = {
    totalUnits,
    available: countStatus('available'),
    reserved: countStatus('reserved'),
    occupied: countStatus('occupied'),
    maintenance: countStatus('maintenance'),
    pendingReservations: pendingCount,
    waitlisted: waitlistedCount,
    activeRentals: rentals.length,
    occupancyPct: totalUnits ? Math.round((countStatus('occupied') / totalUnits) * 100) : null,
    monthRevenueCents: payments.filter((p) => p.paid_on >= monthStart).reduce((sum, p) => sum + p.amount_cents, 0),
    monthPaymentCount: payments.filter((p) => p.paid_on >= monthStart).length,
    verifiedPaymentCount: payments.length,
    expectedMonthlyCents: rentals.reduce((sum, r) => sum + r.monthly_rate_cents, 0),
  }

  const typeName = buildTypeLookup(types)
  const byCategory = categories.map((c) => {
    const inCat = units.filter((u) => u.category_id === c.id)
    return {
      id: c.id,
      label: c.name,
      total: inCat.length,
      available: inCat.filter((u) => u.status === 'available').length,
      reserved: inCat.filter((u) => u.status === 'reserved').length,
      occupied: inCat.filter((u) => u.status === 'occupied').length,
      maintenance: inCat.filter((u) => u.status === 'maintenance').length,
    }
  })

  const threshold = settings?.lowAvailabilityThreshold ?? 2
  const lowAvailability = types
    .map((t) => {
      const inType = units.filter((u) => u.unit_type_id === t.id)
      const available = inType.filter((u) => u.status === 'available').length
      return { unitTypeId: t.id, label: `${t.name}, ${t.dims}`, available, total: inType.length }
    })
    .filter((x) => x.total > 0 && x.available > 0 && x.available <= threshold)

  return {
    stats,
    byCategory,
    lowAvailability,
    recentReservations: reservationRows.map((r) => mapReservation(r)),
    upcomingMoveIns: upcoming.map((r) => mapReservation(r)),
    recentActivity: recentAudit.map((a) => ({ id: a.id, action: a.action, actorLabel: a.actor_label, entityType: a.entity_type, entityId: a.entity_id, metadata: a.metadata, createdAt: a.created_at })),
    notifications: notificationData.notifications,
    unreadCount: notificationData.unreadCount,
    generatedAt: new Date().toISOString(),
  }
}

function buildAnalytics({ days, units, types, categories, reservations, rentals, payments, events, settings }) {
  const now = new Date()
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const start = new Date(todayUtc)
  start.setUTCDate(start.getUTCDate() - (days - 1))
  const startKey = start.toISOString().slice(0, 10)
  const dayKeys = Array.from({ length: days }, (_, i) => {
    const d = new Date(start)
    d.setUTCDate(d.getUTCDate() + i)
    return d.toISOString().slice(0, 10)
  })
  const dayIndex = new Map(dayKeys.map((k, i) => [k, i]))
  const labelDay = (key) => {
    const d = new Date(`${key}T00:00:00Z`)
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }
  const inRange = (iso) => iso && iso.slice(0, 10) >= startKey
  const emptyBuckets = () => Object.fromEntries(dayKeys.map((k) => [k, 0]))

  const total = units.length
  const statusCount = (s) => units.filter((u) => u.status === s).length
  const availability = {
    total,
    available: statusCount('available'),
    reserved: statusCount('reserved'),
    occupied: statusCount('occupied'),
    maintenance: statusCount('maintenance'),
    occupancyPct: total ? Math.round((statusCount('occupied') / total) * 100) : null,
  }
  const byCategory = categories.map((c) => {
    const list = units.filter((u) => u.category_id === c.id)
    return {
      id: c.id,
      label: c.name,
      total: list.length,
      available: list.filter((u) => u.status === 'available').length,
      occupied: list.filter((u) => u.status === 'occupied').length,
      reserved: list.filter((u) => u.status === 'reserved').length,
      maintenance: list.filter((u) => u.status === 'maintenance').length,
    }
  })

  const periodReservations = reservations.filter((r) => inRange(r.created_at))
  const requestBuckets = emptyBuckets()
  const confirmedBuckets = emptyBuckets()
  const waitlistBuckets = emptyBuckets()
  for (const r of periodReservations) {
    const key = r.created_at.slice(0, 10)
    if (requestBuckets[key] != null) requestBuckets[key] += 1
    if (r.status === 'confirmed' || r.status === 'completed') confirmedBuckets[key] += 1
    if (r.kind === 'waitlist' || r.status === 'waitlisted') waitlistBuckets[key] += 1
  }
  const reservationTrend = dayKeys.map((k) => ({ date: k, label: labelDay(k), requests: requestBuckets[k], confirmed: confirmedBuckets[k], waitlisted: waitlistBuckets[k] }))

  const typeName = buildTypeLookup(types)
  const requestedMap = new Map()
  for (const r of periodReservations) {
    const key = r.requested_unit_type_id || `other:${r.requested_size || 'Not specified'}`
    const label = r.requested_unit_type_id && typeName.has(r.requested_unit_type_id)
      ? `${typeName.get(r.requested_unit_type_id).name}, ${typeName.get(r.requested_unit_type_id).dims}`
      : r.requested_size || 'Not specified'
    requestedMap.set(key, { id: key, label, count: (requestedMap.get(key)?.count || 0) + 1, confirmed: (requestedMap.get(key)?.confirmed || 0) + (['confirmed', 'completed'].includes(r.status) ? 1 : 0) })
  }
  const mostRequested = [...requestedMap.values()].sort((a, b) => b.count - a.count).slice(0, 6)

  const periodPayments = payments.filter((p) => p.paid_on >= startKey)
  const revenueBuckets = emptyBuckets()
  for (const p of periodPayments) if (revenueBuckets[p.paid_on] != null) revenueBuckets[p.paid_on] += p.amount_cents
  const revenueTrend = dayKeys.map((k) => ({ date: k, label: labelDay(k), verifiedCents: revenueBuckets[k] }))
  const activeRentals = rentals.filter((r) => r.status === 'active')
  const expectedMonthlyCents = activeRentals.reduce((sum, r) => sum + r.monthly_rate_cents, 0)
  const confirmedWithoutRental = reservations.filter((r) => r.status === 'confirmed').length

  const business = {
    availability,
    byCategory,
    reservationTrend,
    mostRequested,
    requestsInPeriod: periodReservations.length,
    revenue: {
      verifiedInPeriodCents: periodPayments.reduce((sum, p) => sum + p.amount_cents, 0),
      verifiedPaymentCountInPeriod: periodPayments.length,
      hasAnyVerifiedPayments: payments.some((p) => p.status === 'verified'),
      revenueTrend,
      expectedMonthlyCents,
      activeRentalCount: activeRentals.length,
      confirmedWithoutRentalCount: confirmedWithoutRental,
      note: 'Verified revenue only counts payment records the owner has verified. Expected monthly rent is the sum of active rental agreements, not money received.',
    },
    notes: {
      units: total === 0 ? 'No storage units have been entered yet. Add real inventory in Storage Units to see occupancy.' : null,
      payments: payments.length === 0 ? 'No verified payments have been recorded yet, so actual revenue is not available.' : null,
    },
  }

  const periodEvents = events.filter((e) => inRange(e.created_at))
  const visitors = new Set(periodEvents.map((e) => e.visitor_hash).filter(Boolean))
  const pageViews = periodEvents.filter((e) => e.event === 'page_view')
  const listingViews = periodEvents.filter((e) => e.event === 'listing_view')
  const websiteReservations = periodReservations.filter((r) => WEBSITE_SOURCES.has(String(r.source || '').toLowerCase()))
  const confirmedWebsite = websiteReservations.filter((r) => r.status === 'confirmed' || r.status === 'completed')
  const eventBuckets = { visitorSets: Object.fromEntries(dayKeys.map((k) => [k, new Set()])), pageViews: emptyBuckets(), requests: emptyBuckets(), confirmed: emptyBuckets() }
  for (const e of periodEvents) {
    const key = e.created_at.slice(0, 10)
    if (!eventBuckets.pageViews[key] && eventBuckets.pageViews[key] !== 0) continue
    if (e.visitor_hash) eventBuckets.visitorSets[key].add(e.visitor_hash)
    if (e.event === 'page_view') eventBuckets.pageViews[key] += 1
  }
  for (const r of websiteReservations) {
    const key = r.created_at.slice(0, 10)
    if (eventBuckets.requests[key] != null) eventBuckets.requests[key] += 1
    if (eventBuckets.confirmed[key] != null && ['confirmed', 'completed'].includes(r.status)) eventBuckets.confirmed[key] += 1
  }
  const websiteDaily = dayKeys.map((k) => ({ date: k, label: labelDay(k), visitors: eventBuckets.visitorSets[k].size, pageViews: eventBuckets.pageViews[k], requests: eventBuckets.requests[k], confirmed: eventBuckets.confirmed[k] }))

  const listingMap = new Map()
  for (const e of listingViews) {
    const key = e.listing_id || 'unknown'
    const t = typeName.get(key)
    listingMap.set(key, {
      id: key,
      label: t ? `${t.name}, ${t.dims}` : key === 'unknown' ? 'Unknown listing' : key,
      views: (listingMap.get(key)?.views || 0) + 1,
    })
  }
  const popularListings = [...listingMap.values()].sort((a, b) => b.views - a.views).slice(0, 6)

  const website = {
    eventsCount: periodEvents.length,
    hasData: periodEvents.length > 0 || websiteReservations.length > 0,
    uniqueVisitors: visitors.size,
    pageViews: pageViews.length,
    listingViews: listingViews.length,
    requests: websiteReservations.length,
    confirmedReservations: confirmedWebsite.length,
    requestRatePct: visitors.size > 0 ? Math.round((websiteReservations.length / visitors.size) * 1000) / 10 : null,
    confirmationRatePct: websiteReservations.length > 0 ? Math.round((confirmedWebsite.length / websiteReservations.length) * 1000) / 10 : null,
    daily: websiteDaily,
    popularListings,
    note: 'First-party, cookieless analytics. Visitors are counted with a daily rotating salted hash; no raw IP addresses are stored and GPC/DNT requests are skipped.',
  }

  return {
    days,
    from: startKey,
    to: todayUtc.toISOString().slice(0, 10),
    generatedAt: now.toISOString(),
    business,
    website,
  }
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------
function csvCell(value) {
  if (value == null) return ''
  let text = String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function toCsv(headers, rows) {
  return [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))].join('\r\n') + '\r\n'
}

function csvResponse(res, filename, csv) {
  sendText(res, 200, csv, 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${filename}"` })
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------
async function handleUnits(req, res, ctx, url, session, path) {
  const { service } = ctx
  const method = req.method

  if (path === '/api/admin/catalog' && method === 'GET') {
    sendJson(res, 200, await loadCatalogBasics(service))
    return true
  }

  if (path === '/api/admin/units/export' && method === 'GET') {
    const units = await selectMany(service.from('storage_units').select('*').order('created_at'), 'units-export')
    const basics = await loadCatalogBasics(service)
    const cats = new Map(basics.categories.map((c) => [c.id, c.name]))
    const types = buildTypeLookup(basics.unitTypes)
    const csv = toCsv(
      ['unit_number', 'category', 'type', 'size', 'width_ft', 'depth_ft', 'monthly_price_usd', 'status', 'notes', 'created_at'],
      units.map((u) => [
        u.unit_number, cats.get(u.category_id) || u.category_id, types.get(u.unit_type_id)?.name || u.unit_type_id,
        u.exact_size || types.get(u.unit_type_id)?.dims || '', u.width_ft ?? '', u.depth_ft ?? '',
        u.monthly_price_cents == null ? '' : (u.monthly_price_cents / 100).toFixed(2), u.status, u.notes || '', u.created_at,
      ]),
    )
    await audit(service, session, 'units.exported', 'storage_unit', null, { count: units.length })
    csvResponse(res, `schultz-units-${new Date().toISOString().slice(0, 10)}.csv`, csv)
    return true
  }

  if (path === '/api/admin/units/import' && method === 'POST') {
    const { rows } = parse(unitImportSchema, await readBody(req))
    const basics = await loadCatalogBasics(service)
    const types = buildTypeLookup(basics.unitTypes)
    const seen = new Set()
    const prepared = []
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]
      const line = i + 2
      const key = row.unitNumber.trim().toLowerCase()
      if (seen.has(key)) throw new HttpError(400, 'duplicate_in_file', `Row ${line}: unit number “${row.unitNumber}” appears more than once in the file.`)
      seen.add(key)
      const type = types.get(row.unitTypeId)
      if (!type) throw new HttpError(400, 'invalid_unit_type', `Row ${line}: choose a valid storage type.`)
      if (row.categoryId && type.categoryId !== row.categoryId) throw new HttpError(400, 'type_category_mismatch', `Row ${line}: that storage type belongs to a different category.`)
      prepared.push({
        unit_number: row.unitNumber.trim(),
        category_id: type.categoryId,
        unit_type_id: type.id,
        exact_size: row.exactSize || type.dims,
        width_ft: row.widthFt ?? type.widthFt ?? null,
        depth_ft: row.depthFt ?? null,
        monthly_price_cents: row.monthlyPriceCents ?? null,
        status: row.status || 'available',
        notes: row.notes || null,
      })
    }
    const existing = await selectMany(service.from('storage_units').select('unit_number'), 'units-import-existing')
    const existingSet = new Set(existing.map((u) => String(u.unit_number).toLowerCase()))
    const clashes = prepared.filter((p) => existingSet.has(p.unit_number.toLowerCase())).map((p) => p.unit_number)
    if (clashes.length) throw new HttpError(409, 'unit_numbers_exist', `These unit numbers already exist: ${clashes.slice(0, 8).join(', ')}${clashes.length > 8 ? '…' : ''}. Nothing was imported.`)
    const inserted = await exec(service.from('storage_units').insert(prepared).select('id'), 'units-import')
    await audit(service, session, 'units.imported', 'storage_unit', null, { count: inserted.length })
    await safeRpc(service, 'admin_generate_alerts')
    sendJson(res, 201, { ok: true, imported: inserted.length })
    return true
  }

  if (path === '/api/admin/units' && method === 'GET') {
    const includeArchived = url.searchParams.get('includeArchived') === '1'
    let query = service.from('storage_units').select('*').order('created_at')
    if (!includeArchived) query = query.is('archived_at', null).neq('status', 'archived')
    const [units, basics, confirmed, activeRentals] = await Promise.all([
      selectMany(query, 'units'),
      loadCatalogBasics(service),
      selectMany(service.from('reservations').select('id, assigned_unit_id, hold_expires_at, customer_id, customers!reservations_customer_id_fkey(full_name)').eq('status', 'confirmed'), 'units-reservations'),
      selectMany(service.from('rentals').select('id, unit_id, customer_id, move_in_date, monthly_rate_cents, customers!rentals_customer_id_fkey(full_name)').eq('status', 'active'), 'units-rentals'),
    ])
    const resByUnit = new Map(confirmed.filter((r) => r.assigned_unit_id).map((r) => [r.assigned_unit_id, r]))
    const rentalByUnit = new Map(activeRentals.map((r) => [r.unit_id, r]))
    const cats = new Map(basics.categories.map((c) => [c.id, c]))
    const types = buildTypeLookup(basics.unitTypes)
    const statusOrder = { available: 0, reserved: 1, occupied: 2, maintenance: 3, archived: 4 }
    const mapped = units
      .map((u) => {
        const r = resByUnit.get(u.id)
        const rental = rentalByUnit.get(u.id)
        const extra = {
          categoryName: cats.get(u.category_id)?.name || u.category_id,
          unitTypeName: types.get(u.unit_type_id)?.name || u.unit_type_id,
          unitTypeDims: types.get(u.unit_type_id)?.dims || null,
          activeReservation: r ? { id: r.id, customerName: r.customers?.full_name || 'Customer', holdExpiresAt: r.hold_expires_at } : null,
          activeRental: rental ? { id: rental.id, customerName: rental.customers?.full_name || 'Customer', moveInDate: rental.move_in_date, monthlyRateCents: rental.monthly_rate_cents } : null,
          customerName: rental?.customers?.full_name || r?.customers?.full_name || null,
        }
        return mapUnit(u, extra)
      })
      .sort((a, b) => (statusOrder[a.status] - statusOrder[b.status]) || String(a.unitNumber).localeCompare(String(b.unitNumber), undefined, { numeric: true }))
    sendJson(res, 200, { units: mapped, ...basics, threshold: (await loadSettings(service))?.lowAvailabilityThreshold ?? 2 })
    return true
  }

  if (path === '/api/admin/units' && method === 'POST') {
    const body = parse(unitSchema, await readBody(req))
    const type = await validateUnitRefs(service, { categoryId: body.categoryId, unitTypeId: body.unitTypeId })
    const row = await exec(
      service.from('storage_units').insert({
        unit_number: body.unitNumber.trim(),
        category_id: type.category_id,
        unit_type_id: type.id,
        exact_size: body.exactSize || type.dims,
        width_ft: body.widthFt ?? type.width_ft ?? null,
        depth_ft: body.depthFt ?? null,
        monthly_price_cents: body.monthlyPriceCents ?? null,
        status: body.status || 'available',
        notes: body.notes || null,
      }).select('*').single(),
      'unit-create',
    )
    await audit(service, session, 'unit.created', 'storage_unit', row.id, { unit_number: row.unit_number, unit_type_id: row.unit_type_id, price_cents: row.monthly_price_cents })
    await safeRpc(service, 'admin_generate_alerts')
    sendJson(res, 201, { unit: mapUnit(row, { categoryName: type.category_id, unitTypeName: type.name, unitTypeDims: type.dims }) })
    return true
  }

  const unitMatch = path.match(/^\/api\/admin\/units\/([0-9a-fA-F-]{36})(?:\/(status|archive))?$/)
  if (unitMatch) {
    const id = unitMatch[1]
    const action = unitMatch[2]
    const unit = await maybeSingle(service.from('storage_units').select('*').eq('id', id), 'unit')
    if (!unit) throw new HttpError(404, 'unit_not_found', 'Unit not found.')

    if (!action && method === 'PATCH') {
      const body = parse(unitPatchSchema, await readBody(req))
      if (unit.status === 'archived' || unit.archived_at) throw new HttpError(409, 'unit_archived', 'Restore this unit before editing it.')
      const updates = {}
      const newTypeId = body.unitTypeId ?? unit.unit_type_id
      const newCategoryId = body.categoryId ?? unit.category_id
      const typeChanged = newTypeId !== unit.unit_type_id || newCategoryId !== unit.category_id
      if (typeChanged && ['reserved', 'occupied'].includes(unit.status)) {
        throw new HttpError(409, 'unit_in_use', 'This unit is reserved or occupied. Change its type after canceling the reservation or ending the rental.')
      }
      let type = typeForUnit((await loadCatalogBasics(service)).unitTypes, newTypeId)
      if (!type) throw new HttpError(400, 'invalid_unit_type', 'Choose a valid storage type.')
      if (type.categoryId !== newCategoryId) throw new HttpError(400, 'type_category_mismatch', 'That storage type belongs to a different category.')
      if (body.unitNumber !== undefined) updates.unit_number = body.unitNumber.trim()
      if (body.categoryId !== undefined || body.unitTypeId !== undefined) {
        updates.category_id = type.categoryId
        updates.unit_type_id = type.id
        if (body.exactSize === undefined) updates.exact_size = type.dims
      }
      if (body.exactSize !== undefined) updates.exact_size = body.exactSize || type.dims
      if (body.widthFt !== undefined) updates.width_ft = body.widthFt
      if (body.depthFt !== undefined) updates.depth_ft = body.depthFt
      if (body.monthlyPriceCents !== undefined) updates.monthly_price_cents = body.monthlyPriceCents
      if (body.notes !== undefined) updates.notes = body.notes
      if (!Object.keys(updates).length) {
        sendJson(res, 200, { unit: mapUnit(unit) })
        return true
      }
      const updated = await exec(service.from('storage_units').update(updates).eq('id', id).select('*').single(), 'unit-update')
      await audit(service, session, 'unit.updated', 'storage_unit', id, { unit_number: updated.unit_number, fields: Object.keys(updates) })
      await safeRpc(service, 'admin_generate_alerts')
      sendJson(res, 200, { unit: mapUnit(updated, { categoryName: type.categoryId, unitTypeName: type.name, unitTypeDims: type.dims }) })
      return true
    }

    if (action === 'status' && method === 'POST') {
      const body = parse(unitStatusSchema, await readBody(req))
      if (unit.status === 'archived' || unit.archived_at) throw new HttpError(409, 'unit_archived', 'Archived units cannot change availability.')
      if (['reserved', 'occupied'].includes(unit.status)) {
        throw new HttpError(409, 'unit_in_use', unit.status === 'occupied' ? 'End the active rental before changing availability.' : 'Cancel or unassign the reservation before changing availability.')
      }
      const updated = await exec(service.from('storage_units').update({ status: body.status }).eq('id', id).select('*').single(), 'unit-status')
      await audit(service, session, 'unit.status_changed', 'storage_unit', id, { from: unit.status, to: body.status, unit_number: unit.unit_number })
      await safeRpc(service, 'admin_generate_alerts')
      sendJson(res, 200, { unit: mapUnit(updated) })
      return true
    }

    if (action === 'archive' && method === 'POST') {
      if (unit.status === 'archived' || unit.archived_at) {
        sendJson(res, 200, { unit: mapUnit(unit) })
        return true
      }
      if (['reserved', 'occupied'].includes(unit.status)) {
        throw new HttpError(409, 'unit_in_use', 'Cancel the reservation or end the rental before archiving this unit.')
      }
      const updated = await exec(service.from('storage_units').update({ status: 'archived', archived_at: new Date().toISOString() }).eq('id', id).select('*').single(), 'unit-archive')
      await audit(service, session, 'unit.archived', 'storage_unit', id, { unit_number: unit.unit_number })
      sendJson(res, 200, { unit: mapUnit(updated) })
      return true
    }

    if (!action && method === 'DELETE') {
      const [resCount, rentalCount] = await Promise.all([
        service.from('reservations').select('id', { count: 'exact', head: true }).eq('assigned_unit_id', id),
        service.from('rentals').select('id', { count: 'exact', head: true }).eq('unit_id', id),
      ])
      if ((resCount.count || 0) > 0 || (rentalCount.count || 0) > 0) {
        throw new HttpError(409, 'unit_has_history', 'This unit has reservation or rental history. Archive it instead to keep your records.')
      }
      await exec(service.from('storage_units').delete().eq('id', id), 'unit-delete')
      await audit(service, session, 'unit.deleted', 'storage_unit', id, { unit_number: unit.unit_number })
      sendJson(res, 200, { ok: true })
      return true
    }
  }

  return false
}

async function handleReservations(req, res, ctx, url, session, path) {
  const { service } = ctx
  const method = req.method

  if (path === '/api/admin/reservations/export' && method === 'GET') {
    const rows = await selectMany(service.from('reservations').select(RESERVATION_SELECT).order('created_at', { ascending: false }), 'reservations-export')
    const csv = toCsv(
      ['reference', 'status', 'kind', 'customer_name', 'email', 'phone', 'requested_type', 'requested_size', 'preferred_move_in_date', 'assigned_unit', 'source', 'created_at', 'message', 'admin_notes'],
      rows.map((r) => {
        const m = mapReservation(r)
        return [m.reference, m.status, m.kind, m.customer.fullName, m.customer.email || '', m.customer.phone || '', m.requestedTypeName || '', m.requestedSize || '', m.preferredMoveInDate || '', m.assignedUnit?.unitNumber || '', m.source, m.createdAt, m.message || '', m.adminNotes || '']
      }),
    )
    await audit(service, session, 'reservations.exported', 'reservation', null, { count: rows.length })
    csvResponse(res, `schultz-reservations-${new Date().toISOString().slice(0, 10)}.csv`, csv)
    return true
  }

  if (path === '/api/admin/reservations' && method === 'GET') {
    await safeRpc(service, 'admin_expire_holds')
    const [rows, waitlistRows] = await Promise.all([
      selectMany(service.from('reservations').select(RESERVATION_SELECT).order('created_at', { ascending: false }).limit(500), 'reservations'),
      selectMany(service.from('waitlist_entries').select('*').order('created_at', { ascending: false }).limit(1000), 'waitlist'),
    ])
    const waitlistByReservation = {}
    for (const entry of waitlistRows) {
      if (entry.reservation_id && !waitlistByReservation[entry.reservation_id]) {
        waitlistByReservation[entry.reservation_id] = { id: entry.id, status: entry.status, requestedSize: entry.requested_size, desiredDate: entry.desired_date, notes: entry.notes, createdAt: entry.created_at }
      }
    }
    const reservations = rows.map((r) => mapReservation(r, waitlistByReservation))
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const status = url.searchParams.get('status') || 'all'
    const counts = { all: reservations.length, pending: 0, confirmed: 0, waitlisted: 0, completed: 0, canceled: 0 }
    for (const r of reservations) counts[r.status] = (counts[r.status] || 0) + 1
    let filtered = status === 'all' ? reservations : reservations.filter((r) => r.status === status)
    if (q) {
      filtered = filtered.filter((r) =>
        [r.reference, r.customer.fullName, r.customer.email, r.customer.phone, r.requestedSize, r.requestedTypeName, r.message]
          .filter(Boolean).join(' ').toLowerCase().includes(q),
      )
    }
    sendJson(res, 200, { reservations: filtered, counts, status, q })
    return true
  }

  if (path === '/api/admin/reservations' && method === 'POST') {
    const body = parse(reservationCreateSchema, await readBody(req))
    let customer
    if (body.customerId) {
      if (!isUuid(body.customerId)) throw new HttpError(400, 'invalid_customer', 'Choose a valid customer.')
      customer = await maybeSingle(service.from('customers').select('*').eq('id', body.customerId).is('archived_at', null), 'reservation-customer')
      if (!customer) throw new HttpError(400, 'invalid_customer', 'That customer could not be found. Refresh and choose again.')
    } else {
      customer = await findOrCreateCustomer(service, body.customer)
    }
    let type = null
    if (body.requestedUnitTypeId) {
      type = await maybeSingle(service.from('unit_types').select('*').eq('id', body.requestedUnitTypeId), 'reservation-type')
      if (!type) throw new HttpError(400, 'invalid_unit_type', 'Choose a valid storage type.')
    }
    if (!type && !body.requestedSize) throw new HttpError(400, 'request_details_required', 'Choose a storage type or describe what the customer needs.')
    const status = body.kind === 'waitlist' ? 'waitlisted' : 'pending'
    const row = await exec(
      service.from('reservations').insert({
        customer_id: customer.id,
        kind: body.kind,
        requested_category_id: type?.category_id || null,
        requested_unit_type_id: type?.id || null,
        requested_size: body.requestedSize || type?.dims || null,
        preferred_move_in_date: body.preferredMoveInDate || null,
        message: body.message || null,
        status,
        source: body.source || 'phone',
        admin_notes: body.adminNotes || null,
      }).select('id').single(),
      'reservation-create',
    )
    if (status === 'waitlisted') {
      await exec(service.from('waitlist_entries').insert({
        customer_id: customer.id,
        unit_type_id: type?.id || null,
        requested_size: body.requestedSize || type?.dims || null,
        desired_date: body.preferredMoveInDate || null,
        status: 'waiting',
        reservation_id: row.id,
      }), 'waitlist-create')
    }
    await audit(service, session, 'reservation.created_manually', 'reservation', row.id, { kind: body.kind, status, source: body.source || 'phone' })
    sendJson(res, 201, { reservation: await loadReservationById(service, row.id) })
    return true
  }

  const actionMatch = path.match(/^\/api\/admin\/reservations\/([0-9a-fA-F-]{36})\/(approve|assign-unit|cancel|convert)$/)
  if (actionMatch && method === 'POST') {
    const id = actionMatch[1]
    const action = actionMatch[2]
    if (action === 'approve') {
      const body = parse(reservationApproveSchema, await readBody(req))
      if (body.unitId && !isUuid(body.unitId)) throw new HttpError(400, 'unit_required', 'Choose a valid unit.')
      await rpc(service, 'admin_approve_reservation', { p_actor: session.adminUserId, p_reservation_id: id, p_unit_id: body.unitId || null, p_hold_days: body.holdDays ?? null })
      sendJson(res, 200, { reservation: await loadReservationById(service, id) })
      return true
    }
    if (action === 'assign-unit') {
      const body = parse(reservationAssignSchema, await readBody(req))
      if (!isUuid(body.unitId)) throw new HttpError(400, 'unit_required', 'Choose a valid unit.')
      await rpc(service, 'admin_assign_unit', { p_actor: session.adminUserId, p_reservation_id: id, p_unit_id: body.unitId, p_hold_days: body.holdDays ?? null })
      sendJson(res, 200, { reservation: await loadReservationById(service, id) })
      return true
    }
    if (action === 'cancel') {
      const body = parse(reservationCancelSchema, await readBody(req))
      await rpc(service, 'admin_cancel_reservation', { p_actor: session.adminUserId, p_reservation_id: id, p_reason: body.reason || null })
      sendJson(res, 200, { reservation: await loadReservationById(service, id) })
      return true
    }
    const body = parse(reservationConvertSchema, await readBody(req))
    const rental = await rpc(service, 'admin_convert_reservation', {
      p_actor: session.adminUserId,
      p_reservation_id: id,
      p_move_in_date: body.moveInDate || null,
      p_monthly_rate_cents: body.monthlyPriceCents ?? null,
      p_notes: body.notes || null,
    })
    sendJson(res, 200, { rental: mapRental({ ...rental, customers: null, storage_units: null }), reservation: await loadReservationById(service, id) })
    return true
  }

  const idMatch = path.match(/^\/api\/admin\/reservations\/([0-9a-fA-F-]{36})$/)
  if (idMatch && method === 'PATCH') {
    const id = idMatch[1]
    const body = parse(reservationPatchSchema, await readBody(req))
    const existing = await maybeSingle(service.from('reservations').select('*').eq('id', id), 'reservation')
    if (!existing) throw new HttpError(404, 'reservation_not_found', 'Reservation not found.')
    if (['completed', 'canceled'].includes(existing.status)) throw new HttpError(409, 'invalid_status', 'Completed or canceled reservations cannot be edited.')
    const updates = {}
    if (body.requestedUnitTypeId !== undefined) {
      const type = body.requestedUnitTypeId ? await maybeSingle(service.from('unit_types').select('*').eq('id', body.requestedUnitTypeId), 'reservation-type') : null
      if (body.requestedUnitTypeId && !type) throw new HttpError(400, 'invalid_unit_type', 'Choose a valid storage type.')
      updates.requested_unit_type_id = type?.id || null
      updates.requested_category_id = type?.category_id || null
      if (body.requestedSize === undefined) updates.requested_size = type?.dims || existing.requested_size
    }
    if (body.requestedSize !== undefined) updates.requested_size = body.requestedSize
    if (body.preferredMoveInDate !== undefined) updates.preferred_move_in_date = body.preferredMoveInDate
    if (body.message !== undefined) updates.message = body.message
    if (body.adminNotes !== undefined) updates.admin_notes = body.adminNotes
    if (!Object.keys(updates).length) {
      sendJson(res, 200, { reservation: await loadReservationById(service, id) })
      return true
    }
    await exec(service.from('reservations').update(updates).eq('id', id), 'reservation-update')
    await audit(service, session, 'reservation.updated', 'reservation', id, { fields: Object.keys(updates) })
    sendJson(res, 200, { reservation: await loadReservationById(service, id) })
    return true
  }

  return false
}

async function handleCustomers(req, res, ctx, url, session, path) {
  const { service } = ctx
  const method = req.method
  const idMatch = path.match(/^\/api\/admin\/customers\/([0-9a-fA-F-]{36})$/)

  if (path === '/api/admin/customers' && method === 'GET') {
    const includeArchived = url.searchParams.get('includeArchived') === '1'
    const [rows, reservations, rentals, units, payments] = await Promise.all([
      selectMany(service.from('customers').select('*').order('created_at', { ascending: false }).limit(1000), 'customers'),
      selectMany(service.from('reservations').select('id, customer_id, status, reference, kind, assigned_unit_id, created_at').in('status', ['pending', 'confirmed', 'waitlisted']), 'customers-reservations'),
      selectMany(service.from('rentals').select('id, customer_id, unit_id, status, move_in_date, monthly_rate_cents').eq('status', 'active'), 'customers-rentals'),
      selectMany(service.from('storage_units').select('id, unit_number'), 'customers-units'),
      selectMany(service.from('payments').select('amount_cents, status, rental_id, rentals!payments_rental_id_fkey(customer_id)').eq('status', 'verified'), 'customers-payments'),
    ])
    const unitById = new Map(units.map((u) => [u.id, u]))
    const rentalByCustomer = new Map(rentals.map((r) => [r.customer_id, r]))
    const openResByCustomer = new Map()
    for (const r of reservations) {
      const list = openResByCustomer.get(r.customer_id) || []
      list.push(r)
      openResByCustomer.set(r.customer_id, list)
    }
    const paidByCustomer = new Map()
    for (const p of payments) {
      const cid = p.rentals?.customer_id
      if (cid) paidByCustomer.set(cid, (paidByCustomer.get(cid) || 0) + p.amount_cents)
    }
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    let customers = rows.map((c) => {
      const rental = rentalByCustomer.get(c.id)
      const opens = openResByCustomer.get(c.id) || []
      return {
        ...mapCustomerBasic(c),
        activeRental: rental ? { id: rental.id, unitId: rental.unit_id, unitNumber: unitById.get(rental.unit_id)?.unit_number || '—', moveInDate: rental.move_in_date, monthlyRateCents: rental.monthly_rate_cents } : null,
        openReservations: opens.length,
        pendingReservations: opens.filter((r) => r.status === 'pending').length,
        confirmedReservations: opens.filter((r) => r.status === 'confirmed').length,
        lifetimeVerifiedCents: paidByCustomer.get(c.id) || 0,
      }
    })
    if (!includeArchived) customers = customers.filter((c) => !c.archivedAt)
    if (q) customers = customers.filter((c) => [c.fullName, c.email, c.phone, c.notes].filter(Boolean).join(' ').toLowerCase().includes(q))
    sendJson(res, 200, { customers })
    return true
  }

  if (path === '/api/admin/customers' && method === 'POST') {
    const body = parse(customerCreateSchema, await readBody(req))
    const email = normalizeEmail(body.email)
    const phone = normalizePhone(body.phone)
    if (email) {
      const exists = await maybeSingle(service.from('customers').select('id, full_name').is('archived_at', null).ilike('email', escapeLike(email)).limit(1), 'customer-dup')
      if (exists) throw new HttpError(409, 'customer_exists', `${exists.full_name} already uses that email address. Open their profile instead.`, { existingId: exists.id })
    }
    if (phone) {
      const exists = await maybeSingle(service.from('customers').select('id, full_name').is('archived_at', null).eq('phone', phone).limit(1), 'customer-dup')
      if (exists) throw new HttpError(409, 'customer_exists', `${exists.full_name} already uses that phone number. Open their profile instead.`, { existingId: exists.id })
    }
    const row = await exec(service.from('customers').insert({ full_name: body.fullName.trim(), email, phone, notes: body.notes || null }).select('*').single(), 'customer-create')
    await audit(service, session, 'customer.created', 'customer', row.id, {})
    sendJson(res, 201, { customer: mapCustomerBasic(row) })
    return true
  }

  if (idMatch) {
    const id = idMatch[1]
    if (method === 'GET') {
      const customer = await maybeSingle(service.from('customers').select('*').eq('id', id), 'customer')
      if (!customer) throw new HttpError(404, 'customer_not_found', 'Customer not found.')
      const [reservationRows, rentalRows] = await Promise.all([
        selectMany(service.from('reservations').select(RESERVATION_SELECT).eq('customer_id', id).order('created_at', { ascending: false }), 'customer-reservations'),
        selectMany(service.from('rentals').select(`${RENTAL_SELECT}, payments(*)`).eq('customer_id', id).order('created_at', { ascending: false }), 'customer-rentals'),
      ])
      sendJson(res, 200, {
        customer: mapCustomerBasic(customer),
        reservations: reservationRows.map((r) => mapReservation(r)),
        rentals: rentalRows.map(mapRental),
      })
      return true
    }
    if (method === 'PATCH') {
      const body = parse(customerPatchSchema, await readBody(req))
      const existing = await maybeSingle(service.from('customers').select('*').eq('id', id), 'customer')
      if (!existing) throw new HttpError(404, 'customer_not_found', 'Customer not found.')
      const email = body.email !== undefined ? normalizeEmail(body.email) : existing.email
      const phone = body.phone !== undefined ? normalizePhone(body.phone) : existing.phone
      if (!email && !phone) throw new HttpError(400, 'contact_required', 'Keep at least one contact method: email or phone.')
      const updates = {}
      if (body.fullName !== undefined) updates.full_name = body.fullName.trim()
      if (body.email !== undefined) updates.email = email
      if (body.phone !== undefined) updates.phone = phone
      if (body.notes !== undefined) updates.notes = body.notes
      if (body.archived !== undefined) {
        if (body.archived) {
          const [activeRental, openRes] = await Promise.all([
            service.from('rentals').select('id', { count: 'exact', head: true }).eq('customer_id', id).eq('status', 'active'),
            service.from('reservations').select('id', { count: 'exact', head: true }).eq('customer_id', id).in('status', ['pending', 'confirmed', 'waitlisted']),
          ])
          if ((activeRental.count || 0) > 0 || (openRes.count || 0) > 0) {
            throw new HttpError(409, 'customer_has_open_items', 'This customer has an active rental or open reservation. Resolve those before archiving.')
          }
          updates.archived_at = new Date().toISOString()
        } else {
          updates.archived_at = null
        }
      }
      if (email && email !== existing.email) {
        const clash = await maybeSingle(service.from('customers').select('id').is('archived_at', null).ilike('email', escapeLike(email)).neq('id', id).limit(1), 'customer-dup')
        if (clash) throw new HttpError(409, 'customer_exists', 'Another customer already uses that email address.')
      }
      if (phone && phone !== existing.phone) {
        const clash = await maybeSingle(service.from('customers').select('id').is('archived_at', null).eq('phone', phone).neq('id', id).limit(1), 'customer-dup')
        if (clash) throw new HttpError(409, 'customer_exists', 'Another customer already uses that phone number.')
      }
      if (!Object.keys(updates).length) {
        sendJson(res, 200, { customer: mapCustomerBasic(existing) })
        return true
      }
      const updated = await exec(service.from('customers').update(updates).eq('id', id).select('*').single(), 'customer-update')
      await audit(service, session, body.archived === true ? 'customer.archived' : body.archived === false ? 'customer.restored' : 'customer.updated', 'customer', id, { fields: Object.keys(updates) })
      sendJson(res, 200, { customer: mapCustomerBasic(updated) })
      return true
    }
    if (method === 'DELETE') {
      const existing = await maybeSingle(service.from('customers').select('*').eq('id', id), 'customer')
      if (!existing) throw new HttpError(404, 'customer_not_found', 'Customer not found.')
      const [res, rental, wait] = await Promise.all([
        service.from('reservations').select('id', { count: 'exact', head: true }).eq('customer_id', id),
        service.from('rentals').select('id', { count: 'exact', head: true }).eq('customer_id', id),
        service.from('waitlist_entries').select('id', { count: 'exact', head: true }).eq('customer_id', id),
      ])
      if ((res.count || 0) + (rental.count || 0) + (wait.count || 0) > 0) {
        throw new HttpError(409, 'customer_has_history', 'This customer has reservation, waitlist, or rental history and cannot be permanently deleted. Archive them instead.')
      }
      await exec(service.from('customers').delete().eq('id', id), 'customer-delete')
      await audit(service, session, 'customer.deleted', 'customer', id, {})
      sendJson(res, 200, { ok: true })
      return true
    }
  }
  return false
}

async function handleRentals(req, res, ctx, session, path) {
  const { service } = ctx
  const method = req.method

  if (path === '/api/admin/rentals' && method === 'GET') {
    const rows = await selectMany(service.from('rentals').select(`${RENTAL_SELECT}, payments(*)`).order('created_at', { ascending: false }).limit(500), 'rentals')
    sendJson(res, 200, { rentals: rows.map(mapRental) })
    return true
  }

  const endMatch = path.match(/^\/api\/admin\/rentals\/([0-9a-fA-F-]{36})\/end$/)
  if (endMatch && method === 'POST') {
    const body = parse(rentalEndSchema, await readBody(req))
    const result = await rpc(service, 'admin_end_rental', {
      p_actor: session.adminUserId,
      p_rental_id: endMatch[1],
      p_move_out_date: body.moveOutDate || null,
      p_unit_status: body.unitStatus,
      p_notes: body.notes || null,
    })
    sendJson(res, 200, { rental: mapRental({ ...result, customers: null, storage_units: null, payments: [] }) })
    return true
  }

  const payMatch = path.match(/^\/api\/admin\/rentals\/([0-9a-fA-F-]{36})\/payments$/)
  if (payMatch && method === 'POST') {
    const rentalId = payMatch[1]
    const body = parse(paymentSchema, await readBody(req))
    const rental = await maybeSingle(service.from('rentals').select('id, unit_id, customers!rentals_customer_id_fkey(full_name)').eq('id', rentalId), 'payment-rental')
    if (!rental) throw new HttpError(404, 'rental_not_found', 'Rental not found.')
    const row = await exec(
      service.from('payments').insert({
        rental_id: rentalId,
        amount_cents: body.amountCents,
        paid_on: body.paidOn,
        method: body.method,
        reference: body.reference || null,
        status: 'verified',
        verified_by: session.adminUserId,
        verified_at: new Date().toISOString(),
      }).select('*').single(),
      'payment-create',
    )
    await audit(service, session, 'payment.recorded', 'payment', row.id, { rental_id: rentalId, amount_cents: body.amountCents, method: body.method })
    await exec(service.from('notifications').insert({
      type: 'payment',
      title: 'Payment recorded',
      body: `A verified payment of $${(body.amountCents / 100).toFixed(2)} was recorded for ${rental.customers?.full_name || 'a customer'}.`,
      link: '/admin/customers',
      metadata: { payment_id: row.id, rental_id: rentalId },
    }), 'payment-notification')
    sendJson(res, 201, { payment: mapPayment(row) })
    return true
  }

  const voidMatch = path.match(/^\/api\/admin\/payments\/([0-9a-fA-F-]{36})\/void$/)
  if (voidMatch && method === 'POST') {
    const id = voidMatch[1]
    const existing = await maybeSingle(service.from('payments').select('*').eq('id', id), 'payment')
    if (!existing) throw new HttpError(404, 'payment_not_found', 'Payment not found.')
    if (existing.status === 'void') {
      sendJson(res, 200, { payment: mapPayment(existing) })
      return true
    }
    const updated = await exec(service.from('payments').update({ status: 'void', voided_at: new Date().toISOString() }).eq('id', id).select('*').single(), 'payment-void')
    await audit(service, session, 'payment.voided', 'payment', id, { rental_id: existing.rental_id, amount_cents: existing.amount_cents })
    sendJson(res, 200, { payment: mapPayment(updated) })
    return true
  }

  return false
}

async function handleAnalytics(service, url) {
  const days = Number(url.searchParams.get('days') || 30)
  if (![7, 30, 90].includes(days)) throw new HttpError(400, 'invalid_range', 'Choose 7, 30, or 90 days.')
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  start.setUTCDate(start.getUTCDate() - (days - 1))
  const startIso = start.toISOString()
  const startKey = startIso.slice(0, 10)

  await safeRpc(service, 'admin_expire_holds')
  const [units, types, categories, reservations, rentals, payments, events, settings] = await Promise.all([
    selectMany(service.from('storage_units').select('*').neq('status', 'archived').is('archived_at', null), 'analytics-units'),
    selectMany(service.from('unit_types').select('*').order('sort_order'), 'analytics-types'),
    selectMany(service.from('storage_categories').select('*').order('sort_order'), 'analytics-categories'),
    selectMany(service.from('reservations').select('*').gte('created_at', startIso).limit(5000), 'analytics-reservations'),
    selectMany(service.from('rentals').select('*').limit(5000), 'analytics-rentals'),
    selectMany(service.from('payments').select('*').gte('paid_on', startKey).limit(5000), 'analytics-payments'),
    selectMany(service.from('analytics_events').select('*').gte('created_at', startIso).limit(50000), 'analytics-events'),
    loadSettings(service),
  ])
  const allPayments = payments
  // hasAnyVerifiedPayments should reflect all history, not just the selected period.
  const { count: verifiedCount } = await service.from('payments').select('id', { count: 'exact', head: true }).eq('status', 'verified')
  const analytics = buildAnalytics({
    days,
    units,
    types,
    categories,
    reservations,
    rentals,
    payments: allPayments.map((p) => ({ ...p })),
    events,
    settings,
  })
  analytics.business.revenue.hasAnyVerifiedPayments = (verifiedCount || 0) > 0
  return analytics
}

// ---------------------------------------------------------------------------
// Main admin dispatcher
// ---------------------------------------------------------------------------
export async function handleAdmin(req, res, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '')
  if (!path.startsWith('/api/admin')) return false
  if (!ctx.configured) {
    throw new HttpError(503, 'not_configured', 'The admin backend is not connected to Supabase yet. Follow docs/SETUP.md to connect the free project.')
  }
  const session = await requireAdmin(req, ctx)
  const method = req.method
  if (method !== 'GET') assertSameOrigin(req, ctx.config)
  const { service } = ctx

  if (path === '/api/admin/overview' && method === 'GET') {
    await runMaintenance(service)
    sendJson(res, 200, await handleOverview(service))
    return true
  }

  if (path === '/api/admin/analytics' && method === 'GET') {
    sendJson(res, 200, await handleAnalytics(service, url))
    return true
  }

  if (path === '/api/admin/notifications' && method === 'GET') {
    const data = await loadNotifications(service, {
      unreadOnly: url.searchParams.get('unread') === '1',
      limit: Number(url.searchParams.get('limit') || 50),
    })
    sendJson(res, 200, data)
    return true
  }

  if (path === '/api/admin/notifications/read' && method === 'POST') {
    const body = parse(notificationsReadSchema, await readBody(req))
    const now = new Date().toISOString()
    if (body.all) {
      await exec(service.from('notifications').update({ read_at: now }).is('read_at', null), 'notifications-read-all')
    } else if (body.ids?.length) {
      await exec(service.from('notifications').update({ read_at: now }).in('id', body.ids).is('read_at', null), 'notifications-read')
    }
    const data = await loadNotifications(service, { limit: 20 })
    sendJson(res, 200, { ok: true, unreadCount: data.unreadCount, notifications: data.notifications })
    return true
  }

  if (path === '/api/admin/audit' && method === 'GET') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 50), 1), 200)
    const rows = await selectMany(service.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(limit), 'audit')
    sendJson(res, 200, { activity: rows.map((a) => ({ id: a.id, action: a.action, actorLabel: a.actor_label, entityType: a.entity_type, entityId: a.entity_id, metadata: a.metadata, createdAt: a.created_at })) })
    return true
  }

  if (path === '/api/admin/settings' && method === 'GET') {
    const [settings, basics, codes] = await Promise.all([
      loadSettings(service),
      loadCatalogBasics(service),
      service.from('admin_recovery_codes').select('id', { count: 'exact', head: true }).eq('admin_user_id', session.adminUserId).is('used_at', null),
    ])
    const { data: usernameRow } = await service.from('admin_usernames').select('username').eq('admin_user_id', session.adminUserId).maybeSingle()
    sendJson(res, 200, {
      settings,
      ...basics,
      account: { username: usernameRow?.username || session.username, email: session.email, displayName: session.displayName, mfaEnrolled: session.mfaEnrolled, recoveryCodesRemaining: codes.count || 0 },
    })
    return true
  }

  if (path === '/api/admin/settings' && method === 'PATCH') {
    const body = parse(settingsPatchSchema, await readBody(req))
    const existing = await maybeSingle(service.from('business_settings').select('*').eq('id', true), 'settings')
    const updates = {}
    const map = {
      businessName: 'business_name', street: 'street', cityLine: 'city_line', phone: 'phone', email: 'email', hours: 'hours',
      announcement: 'announcement', announcementActive: 'announcement_active', holdDays: 'hold_days',
      lowAvailabilityThreshold: 'low_availability_threshold', waitlistEnabled: 'waitlist_enabled', publicPricingEnabled: 'public_pricing_enabled',
      notifyNewReservations: 'notify_new_reservations', notifyWaitlist: 'notify_waitlist', notifyLowAvailability: 'notify_low_availability',
      notifyMoveInReminders: 'notify_move_in_reminders',
    }
    for (const [camel, snake] of Object.entries(map)) if (body[camel] !== undefined) updates[snake] = body[camel]
    if (body.announcementStartsAt !== undefined) updates.announcement_starts_at = body.announcementStartsAt ? new Date(body.announcementStartsAt).toISOString() : null
    if (body.announcementEndsAt !== undefined) updates.announcement_ends_at = body.announcementEndsAt ? new Date(body.announcementEndsAt).toISOString() : null
    const startAt = updates.announcement_starts_at !== undefined ? updates.announcement_starts_at : existing.announcement_starts_at
    const endAt = updates.announcement_ends_at !== undefined ? updates.announcement_ends_at : existing.announcement_ends_at
    if (startAt && endAt && new Date(startAt) >= new Date(endAt)) throw new HttpError(400, 'invalid_announcement_window', 'The announcement end time must be after its start time.')
    const announcementText = updates.announcement !== undefined ? updates.announcement : existing.announcement
    const active = updates.announcement_active !== undefined ? updates.announcement_active : existing.announcement_active
    if (active && !String(announcementText || '').trim()) throw new HttpError(400, 'announcement_required', 'Write an announcement before publishing it.')
    if (Object.keys(updates).length) {
      const row = await exec(service.from('business_settings').update(updates).eq('id', true).select('*').single(), 'settings-update')
      await audit(service, session, 'settings.updated', 'business_settings', 'true', { fields: Object.keys(updates) })
      sendJson(res, 200, { settings: mapSettings(row) })
    } else {
      sendJson(res, 200, { settings: mapSettings(existing) })
    }
    return true
  }

  if (path === '/api/admin/settings/pricing' && method === 'POST') {
    const { prices } = parse(unitTypePricingSchema, await readBody(req))
    const types = await selectMany(service.from('unit_types').select('id'), 'pricing-types')
    const valid = new Set(types.map((t) => t.id))
    for (const item of prices) {
      if (!valid.has(item.unitTypeId)) throw new HttpError(400, 'invalid_unit_type', 'One of the selected storage types no longer exists. Refresh and try again.')
    }
    for (const item of prices) {
      await exec(service.from('unit_types').update({ default_monthly_price_cents: item.defaultMonthlyPriceCents }).eq('id', item.unitTypeId), 'pricing-update')
      await audit(service, session, 'pricing.updated', 'unit_type', item.unitTypeId, { default_price_cents: item.defaultMonthlyPriceCents })
    }
    const updated = await loadSettings(service)
    sendJson(res, 200, { ok: true, updated: prices.length })
    return true
  }

  if (await handleUnits(req, res, ctx, url, session, path)) return true
  if (await handleReservations(req, res, ctx, url, session, path)) return true
  if (await handleCustomers(req, res, ctx, url, session, path)) return true
  if (await handleRentals(req, res, ctx, session, path)) return true

  throw new HttpError(404, 'not_found', 'That admin endpoint does not exist.')
}
