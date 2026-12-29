export class ApiError extends Error {
  constructor(status, code, message, data = {}) {
    super(message || 'Something went wrong. Try again.')
    this.name = 'ApiError'
    this.status = status
    this.code = code || 'error'
    this.data = data
  }
}

/**
 * Calls the same-origin API. Authentication lives in HttpOnly cookies, so no
 * tokens are ever read or written by browser JavaScript.
 */
export async function api(path, { method = 'GET', body, signal } = {}) {
  const isAuthPath = path.startsWith('/auth/')
  let response
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new ApiError(0, 'network', 'We could not reach the server. Check your connection and try again.')
  }

  let data = null
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null)
  } else {
    data = await response.text().catch(() => '')
  }

  if (!response.ok) {
    const payload = data && typeof data === 'object' ? data : {}
    const error = new ApiError(response.status, payload.error || `http_${response.status}`, payload.message || 'That request did not go through. Try again.', payload)
    if (response.status === 401 && path.startsWith('/admin/') && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('admin:unauthorized', { detail: { code: error.code } }))
    }
    throw error
  }
  // Every authenticated admin request extends the server-side idle window.
  if (path.startsWith('/admin/') && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('admin:activity', { detail: { idleMinutes: 30 } }))
  }
  return data
}

export const get = (path, options) => api(path, { ...options, method: 'GET' })
export const post = (path, body, options) => api(path, { ...options, method: 'POST', body: body === undefined ? {} : body })
export const patch = (path, body, options) => api(path, { ...options, method: 'PATCH', body })
export const del = (path, options) => api(path, { ...options, method: 'DELETE' })

/** Download an authenticated CSV export without exposing any token in a URL. */
export async function downloadCsv(path, filename) {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', headers: { Accept: 'text/csv' } })
  if (!response.ok) {
    let payload = {}
    try {
      payload = await response.json()
    } catch {
      payload = {}
    }
    if (response.status === 401) window.dispatchEvent(new CustomEvent('admin:unauthorized'))
    throw new ApiError(response.status, payload.error || 'export_failed', payload.message || 'The export could not be created. Try again.')
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('admin:activity', { detail: { idleMinutes: 30 } }))
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
