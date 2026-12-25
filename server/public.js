import { HttpError, assertSameOrigin, clientIpHash, getClientIp, readBody, sendJson } from './http.js'
import { hmac } from './crypto.js'
import { enforceLimit } from './rateLimit.js'
import { dbError, rpc, selectMany } from './supabase.js'
import { parse, publicReservationSchema, trackSchema } from './validation.js'

const FALLBACK_TENANT_PORTAL =
  'https://www.smdservers.net/SLWebSiteTemplate_V2/login.aspx?sCorpCode=8VtpwpxlJe8ryPg22izolg==&sLocationCode=F3e81MY3f4IcaovtqM7F3w==&1=1'

function mapBusiness(settings) {
  const street = settings.street || '6630 FM 359'
  const cityLine = settings.city_line || 'Richmond, TX 77406'
  const phone = settings.phone || '281-415-6398'
  const phoneDigits = phone.replace(/[^\d+]/g, '')
  return {
    name: settings.business_name || 'Schultz Storage',
    street,
    cityLine,
    phone,
    phoneHref: `tel:${phoneDigits.startsWith('+') ? phoneDigits : `+1${phoneDigits.replace(/\D/g, '')}`}`,
    email: settings.email || 'schultzstorage@outlook.com',
    hours: settings.hours || 'Gate access 24 hours a day, every day',
    directions: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${street}, ${cityLine}`)}`,
    mapEmbed: `https://www.google.com/maps?q=${encodeURIComponent(`${street}, ${cityLine}`)}&z=12&output=embed`,
    tenantPortal: FALLBACK_TENANT_PORTAL,
  }
}

function activeAnnouncement(settings, now = new Date()) {
  if (!settings.announcement_active || !settings.announcement?.trim()) return null
  if (settings.announcement_starts_at && new Date(settings.announcement_starts_at) > now) return null
  if (settings.announcement_ends_at && new Date(settings.announcement_ends_at) < now) return null
  return settings.announcement.trim()
}

export async function handlePublic(req, res, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '')
  const method = req.method

  if (path === '/api/public/catalog' && method === 'GET') {
    if (!ctx.configured) throw new HttpError(503, 'not_configured', 'Live availability is not connected yet.')
    const { service, config } = ctx
    let settings
    try {
      const { data, error } = await service.from('business_settings').select('*').eq('id', true).maybeSingle()
      if (error) throw error
      settings = data || {}
    } catch (error) {
      dbError(error, 'public-settings')
      throw new HttpError(503, 'catalog_unavailable', 'Live availability is temporarily unavailable.')
    }
    const rows = await selectMany(service.from('public_availability').select('*').order('category_sort').order('sort_order'), 'public-catalog')
    const categories = []
    const seen = new Set()
    const types = rows
      .filter((row) => row.is_active)
      .map((row) => {
        if (!seen.has(row.category_id)) {
          seen.add(row.category_id)
          categories.push({ id: row.category_id, slug: row.category_slug, label: row.category_name, sort: row.category_sort })
        }
        return {
          id: row.unit_type_id,
          category: row.category_id,
          categoryLabel: row.category_name,
          name: row.name,
          dims: row.dims,
          area: row.area_label,
          contents: row.contents,
          specs: Array.isArray(row.specs) ? row.specs : [],
          fit: row.fit,
          photo: row.photo_src && row.photo_alt ? { src: row.photo_src, alt: row.photo_alt } : undefined,
          open: row.is_open,
          status: row.status,
          priceFromCents: settings.public_pricing_enabled === false ? null : row.monthly_price_from_cents,
          hasInventory: row.total_count > 0,
        }
      })

    sendJson(res, 200, {
      source: 'supabase',
      updatedAt: new Date().toISOString(),
      business: mapBusiness(settings),
      categories: [{ id: 'all', label: 'All' }, ...categories.sort((a, b) => a.sort - b.sort).map(({ id, label }) => ({ id, label }))],
      types,
      announcement: activeAnnouncement(settings),
      settings: { waitlistEnabled: settings.waitlist_enabled !== false, holdDays: settings.hold_days ?? 3 },
      realtime: { url: config.url, anonKey: config.anonKey, table: 'public_availability' },
    })
    return true
  }

  if (path === '/api/public/reservations' && method === 'POST') {
    if (!ctx.configured) throw new HttpError(503, 'not_configured', 'Reservations are not connected yet. Please call or email us instead.')
    assertSameOrigin(req, ctx.config)
    const body = parse(publicReservationSchema, await readBody(req))
    const { service, config } = ctx
    await enforceLimit(service, clientIpHash(req, config.sessionSecret), 'public_reserve', {
      limit: 10,
      windowSeconds: 3600,
      lockSeconds: 1800,
    })
    const result = await rpc(service, 'submit_reservation', { p_payload: body })
    sendJson(res, result.replayed ? 200 : 201, {
      ok: true,
      reference: result.reference,
      status: result.status,
      kind: result.kind,
      message:
        result.kind === 'waitlist'
          ? 'You are on the waitlist. We will contact you when this size opens up.'
          : 'We received your request. The owner will confirm what is available.',
    })
    return true
  }

  if (path === '/api/public/track' && method === 'POST') {
    if (!ctx.configured) {
      sendJson(res, 202, { ok: true, tracked: false })
      return true
    }
    assertSameOrigin(req, ctx.config)
    if (req.headers?.['sec-gpc'] === '1' || req.headers?.dnt === '1') {
      sendJson(res, 202, { ok: true, tracked: false })
      return true
    }
    const body = parse(trackSchema, await readBody(req))
    const { service, config } = ctx
    try {
      const ip = getClientIp(req)
      const day = new Date().toISOString().slice(0, 10)
      const visitorHash = hmac(`analytics:${day}:${ip}:${req.headers?.['user-agent'] || ''}`, config.sessionSecret)
      let referrerHost = null
      if (req.headers?.referer) {
        try {
          const host = new URL(req.headers.referer).host
          if (host !== req.headers?.host) referrerHost = host.slice(0, 160)
        } catch {
          referrerHost = null
        }
      }
      const pathOnly = (body.path || '/').split('?')[0].slice(0, 200)
      await service.from('analytics_events').insert({
        event: body.event,
        path: pathOnly,
        listing_id: body.listingId || null,
        referrer_host: referrerHost,
        visitor_hash: visitorHash,
      })
    } catch (error) {
      dbError(error, 'track')
    }
    sendJson(res, 202, { ok: true, tracked: true })
    return true
  }

  return false
}
