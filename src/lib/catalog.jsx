import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  business as staticBusiness,
  categories as staticCategories,
  units as staticUnits,
} from '../data/site'

/*
 * Public catalog: the single live source for cards, finder, forms and assistant.
 * - When the Supabase-backed API is configured, /api/public/catalog is the source of truth.
 * - While it is not configured, the site falls back to the existing static copy.
 * - If a configured backend is temporarily unavailable, we never show static data as
 *   live availability: cards drop to “Call for pricing” with a clear notice instead.
 * - Realtime listens only to the anon-readable public.public_availability projection,
 *   with a 60s poll and focus/visibility refresh as fallbacks.
 */

const POLL_MS = 60_000
const MIN_REFRESH_GAP_MS = 4_000
const CatalogContext = createContext(null)

export function formatPrice(cents) {
  if (cents == null || !Number.isFinite(cents)) return 'Call for pricing'
  const dollars = cents / 100
  const text = Number.isInteger(dollars)
    ? dollars.toLocaleString('en-US')
    : dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `From $${text}/month`
}

/* Width/depths are only used for the small floor-plan drawing, so derive them from the dims label. */
export function parseDims(dims = '') {
  const depthPart = dims.split(/[×x]/i)[1] || ''
  const depths = [...depthPart.matchAll(/\d{1,3}/g)].map((m) => Number(m[0])).filter((n) => n > 0)
  const width = Number((dims.match(/^\s*(\d{1,2})/) || [])[1]) || 14
  return { width, depths: depths.length ? depths : [40] }
}

function staticFallbackUnits({ callOnly = false } = {}) {
  return staticUnits.map((unit) => ({
    ...unit,
    status: callOnly ? 'call' : unit.status,
    priceFromCents: null,
    priceLabel: callOnly ? 'Call for pricing' : 'Call for pricing',
    hasInventory: undefined,
  }))
}

export function mapCatalogType(row) {
  const known = staticUnits.find((u) => u.id === row.id)
  const parsed = parseDims(row.dims || '')
  const status = ['available', 'limited', 'waitlist', 'call'].includes(row.status) ? row.status : 'call'
  return {
    id: row.id,
    category: row.category,
    categoryLabel: row.categoryLabel,
    name: row.name,
    dims: row.dims || known?.dims || '',
    width: known?.width ?? parsed.width,
    depths: known?.depths ?? parsed.depths,
    area: row.area || known?.area || '',
    status,
    contents: row.contents || known?.contents,
    specs: Array.isArray(row.specs) && row.specs.length ? row.specs : known?.specs || [],
    fit: row.fit || known?.fit || '',
    photo: row.photo || known?.photo,
    open: Boolean(row.open ?? known?.open),
    priceFromCents: row.priceFromCents ?? null,
    priceLabel: formatPrice(row.priceFromCents),
    hasInventory: row.hasInventory,
  }
}

export function CatalogProvider({ children }) {
  const [state, setState] = useState({
    status: 'loading', // loading | live | fallback | error
    units: staticFallbackUnits(),
    business: staticBusiness,
    categories: staticCategories,
    announcement: null,
    settings: { waitlistEnabled: true, holdDays: 3 },
    realtime: null,
    notice: null,
    updatedAt: null,
  })
  const liveRef = useRef(false)
  const lastFetchRef = useRef(0)
  const inFlightRef = useRef(null)
  const realtimeRef = useRef({ key: '', client: null, channel: null })
  const debounceRef = useRef(null)

  const fetchCatalog = useCallback(async ({ force = false } = {}) => {
    const now = Date.now()
    if (!force && now - lastFetchRef.current < MIN_REFRESH_GAP_MS) return
    if (inFlightRef.current) return inFlightRef.current
    lastFetchRef.current = now

    const run = (async () => {
      try {
        const res = await fetch('/api/public/catalog', { headers: { Accept: 'application/json' }, cache: 'no-store' })
        let body = null
        try {
          body = await res.json()
        } catch {
          body = null
        }
        if (res.ok && body && Array.isArray(body.types)) {
          const types = body.types.map(mapCatalogType)
          liveRef.current = types.length > 0 || Boolean(body.source === 'supabase')
          setState({
            status: 'live',
            units: types,
            business: { ...staticBusiness, ...(body.business || {}) },
            categories: body.categories?.length ? body.categories : staticCategories,
            announcement: body.announcement || null,
            settings: { waitlistEnabled: true, holdDays: 3, ...(body.settings || {}) },
            realtime: body.realtime || null,
            notice: null,
            updatedAt: body.updatedAt || null,
          })
          return
        }
        // Backend not connected yet (or static hosting without the API): keep the existing website copy.
        const code = body?.error
        if (!liveRef.current && (res.status === 503 && code === 'not_configured' || res.status === 404 || !body)) {
          setState((prev) => ({
            ...prev,
            status: 'fallback',
            units: staticFallbackUnits(),
            business: staticBusiness,
            categories: staticCategories,
            announcement: null,
            notice: null,
          }))
          return
        }
        // Configured backend failed after going live: keep last-known live data but say it may be stale.
        if (liveRef.current) {
          setState((prev) => ({ ...prev, notice: 'Live availability could not refresh just now. Call us to confirm today’s openings.' }))
          return
        }
        // Configured but unavailable on first load: do not present static statuses as live.
        setState((prev) => ({
          ...prev,
          status: 'error',
          units: staticFallbackUnits({ callOnly: true }),
          business: staticBusiness,
          categories: staticCategories,
          announcement: null,
          notice: 'Live availability is temporarily unavailable. Call us to confirm today’s openings.',
        }))
      } catch {
        if (liveRef.current) {
          setState((prev) => ({ ...prev, notice: 'Live availability could not refresh just now. Call us to confirm today’s openings.' }))
          return
        }
        setState((prev) => ({
          ...prev,
          status: 'fallback',
          units: staticFallbackUnits(),
          business: staticBusiness,
          categories: staticCategories,
          notice: null,
        }))
      } finally {
        inFlightRef.current = null
      }
    })()

    inFlightRef.current = run
    return run
  }, [])

  // Initial load.
  useEffect(() => {
    fetchCatalog({ force: true })
  }, [fetchCatalog])

  // Polling fallback + refresh when people come back to the tab.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') fetchCatalog()
    }, POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchCatalog()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      clearTimeout(debounceRef.current)
    }
  }, [fetchCatalog])

  // Realtime on the anon-safe availability projection only.
  const rt = state.realtime
  useEffect(() => {
    if (state.status !== 'live' || !rt?.url || !rt?.anonKey) return
    const key = `${rt.url}|${rt.anonKey}|${rt.table || 'public_availability'}`
    if (realtimeRef.current.key === key) return
    let cancelled = false
    const schedule = () => {
      if (cancelled) return
      clearTimeout(debounceRef.current)
      debounceRef.current = setTimeout(() => fetchCatalog(), 400)
    }
    ;(async () => {
      try {
        const { createClient } = await import('@supabase/supabase-js')
        if (cancelled) return
        const client = createClient(rt.url, rt.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          realtime: { params: { eventsPerSecond: 2 } },
        })
        const channel = client
          .channel(`public-availability-${Math.random().toString(36).slice(2)}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: rt.table || 'public_availability' }, schedule)
          .subscribe()
        if (cancelled) {
          client.removeChannel(channel)
          return
        }
        realtimeRef.current = { key, client, channel }
      } catch {
        // Polling and focus refresh still keep availability current.
      }
    })()
    return () => {
      cancelled = true
      const current = realtimeRef.current
      if (current.key === key && current.client) {
        try {
          current.client.removeChannel(current.channel)
        } catch {
          // Ignore cleanup errors.
        }
        realtimeRef.current = { key: '', client: null, channel: null }
      }
    }
  }, [state.status, rt, fetchCatalog])

  const refresh = useCallback(() => fetchCatalog({ force: true }), [fetchCatalog])

  const value = useMemo(() => ({ ...state, refresh, live: state.status === 'live' }), [state, refresh])
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>
}

const fallbackContext = {
  status: 'fallback',
  live: false,
  units: staticFallbackUnits(),
  business: staticBusiness,
  categories: staticCategories,
  announcement: null,
  settings: { waitlistEnabled: true, holdDays: 3 },
  realtime: null,
  notice: null,
  updatedAt: null,
  refresh: () => {},
}

export function useCatalog() {
  return useContext(CatalogContext) || fallbackContext
}
