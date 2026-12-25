/*
 * First-party, cookieless website analytics. Sends one small event to our own API.
 * No cookies, no third parties, and nothing is sent when the visitor has GPC/DNT on.
 * The server stores only a daily rotating HMAC of the request, never the raw IP.
 */
export function trackingAllowed() {
  if (typeof navigator === 'undefined') return false
  const gpc = navigator.globalPrivacyControl === true
  const dnt = navigator.doNotTrack === '1' || window.doNotTrack === '1'
  return !gpc && !dnt
}

export function trackEvent(event, extra = {}) {
  if (typeof window === 'undefined' || !trackingAllowed()) return
  try {
    fetch('/api/public/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event,
        path: window.location.pathname + window.location.search,
        listingId: extra.listingId || null,
      }),
      keepalive: true,
      cache: 'no-store',
    }).catch(() => {})
  } catch {
    // Analytics must never break the page.
  }
}
