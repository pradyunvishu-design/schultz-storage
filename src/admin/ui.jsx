import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, LoaderCircle, RefreshCw, X } from 'lucide-react'

export function cn(...parts) {
  return parts.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------
export function formatMoney(cents, { compact = false } = {}) {
  if (cents == null || Number.isNaN(Number(cents))) return 'Call for pricing'
  const dollars = Number(cents) / 100
  if (compact && Math.abs(dollars) >= 10000) {
    return `$${(dollars / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}k`
  }
  const hasCents = Math.round(dollars * 100) % 100 !== 0
  return dollars.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: hasCents ? 2 : 0, maximumFractionDigits: 2 })
}

export function formatDate(value, options = {}) {
  if (!value) return '—'
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? new Date(`${value}T00:00:00`) : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...options })
}

export function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function formatTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

export function formatRelative(value) {
  if (!value) return '—'
  const date = new Date(value)
  const diff = Date.now() - date.getTime()
  if (Number.isNaN(diff)) return '—'
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return formatDate(value)
}

export function formatPhone(value) {
  if (!value) return '—'
  const digits = String(value).replace(/\D/g, '')
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  if (ten.length === 10) return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`
  return value
}

export function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || '?'
}

export const todayInput = () => {
  const d = new Date()
  const offset = d.getTimezoneOffset()
  return new Date(d.getTime() - offset * 60000).toISOString().slice(0, 10)
}

export function toDateInput(value) {
  if (!value) return ''
  return String(value).slice(0, 10)
}

export function toDateTimeLocal(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const offset = d.getTimezoneOffset()
  return new Date(d.getTime() - offset * 60000).toISOString().slice(0, 16)
}

export function fromDateTimeLocal(value) {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

// ---------------------------------------------------------------------------
// Status maps
// ---------------------------------------------------------------------------
export const UNIT_STATUS = {
  available: { label: 'Available', tone: 'green' },
  reserved: { label: 'Reserved', tone: 'yellow' },
  occupied: { label: 'Occupied', tone: 'red' },
  maintenance: { label: 'Maintenance', tone: 'gray' },
  archived: { label: 'Archived', tone: 'gray' },
}

export const RESERVATION_STATUS = {
  pending: { label: 'Pending', tone: 'yellow' },
  confirmed: { label: 'Confirmed', tone: 'green' },
  waitlisted: { label: 'Waitlisted', tone: 'blue' },
  completed: { label: 'Completed', tone: 'gray' },
  canceled: { label: 'Canceled', tone: 'red' },
}

export const NOTIFICATION_TONES = {
  reservation: 'blue',
  waitlist: 'yellow',
  low_availability: 'red',
  move_in: 'green',
  payment: 'green',
  system: 'gray',
}

export function StatusBadge({ status, kind = 'unit' }) {
  const meta = (kind === 'reservation' ? RESERVATION_STATUS : UNIT_STATUS)[status] || { label: status || 'Unknown', tone: 'gray' }
  return <span className={`adm-badge adm-badge--${meta.tone}`}>{meta.label}</span>
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
const ToastContext = createContext(null)

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const counter = useRef(0)
  const remove = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), [])
  const push = useCallback(
    (type, message) => {
      const id = ++counter.current
      setToasts((list) => [...list.slice(-3), { id, type, message }])
      setTimeout(() => remove(id), type === 'error' ? 6500 : 4500)
    },
    [remove],
  )
  const value = useRef({
    success: (message) => push('success', message),
    error: (message) => push('error', message),
    info: (message) => push('info', message),
  }).current

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 &&
        createPortal(
          <div className="adm-root adm-toasts" aria-live="polite" aria-atomic="false">
            {toasts.map((toast) => (
              <div key={toast.id} role={toast.type === 'error' ? 'alert' : 'status'} className={`adm-toast adm-toast--${toast.type}`}>
                {toast.type === 'success' ? <CheckCircle2 size={18} aria-hidden="true" /> : toast.type === 'error' ? <AlertCircle size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}
                <span>{toast.message}</span>
                <button type="button" className="adm-toast-close" aria-label="Dismiss message" onClick={() => remove(toast.id)}>
                  <X size={15} />
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside ToastProvider')
  return ctx
}

// ---------------------------------------------------------------------------
// Dialog / drawer
// ---------------------------------------------------------------------------
export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md', variant = 'modal', className = '' }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose?.()
      }
    }
    document.addEventListener('keydown', onKey)
    const focusTimer = setTimeout(() => {
      const target = ref.current?.querySelector('[data-autofocus], input:not([type=hidden]), select, textarea, button')
      target?.focus?.({ preventScroll: true })
    }, 40)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener('keydown', onKey)
      clearTimeout(focusTimer)
    }
  }, [open, onClose])

  if (!open) return null
  const drawer = variant === 'drawer'
  return createPortal(
    <div
      className={cn('adm-root', 'adm-overlay', drawer && 'adm-overlay--drawer')}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.()
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Dialog'}
        tabIndex={-1}
        className={cn(drawer ? 'adm-drawer' : 'adm-dialog', !drawer && size === 'lg' && 'adm-dialog--lg', !drawer && size === 'sm' && 'adm-dialog--sm', className)}
      >
        <div className="adm-dialog-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="adm-close-btn" aria-label="Close" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="adm-dialog-body">{children}</div>
        {footer && <div className="adm-dialog-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title = 'Are you sure?',
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Keep it',
  tone = 'danger',
  busy = false,
  children,
}) {
  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" className="adm-btn adm-btn-secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="button" className={cn('adm-btn', tone === 'danger' ? 'adm-btn-danger-solid' : 'adm-btn-primary')} onClick={onConfirm} disabled={busy} data-autofocus>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="adm-stack">
        {message && <p style={{ lineHeight: 1.6 }}>{message}</p>}
        {children}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Small presentational helpers
// ---------------------------------------------------------------------------
export function FullLoader({ label = 'Loading…' }) {
  return (
    <div className="adm-loader" role="status">
      <span className="adm-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}

export function PageLoader({ label = 'Loading…' }) {
  return (
    <div className="adm-card">
      <FullLoader label={label} />
    </div>
  )
}

export function ErrorPanel({ error, onRetry, title = 'We could not load this page' }) {
  const message = error?.message || 'Check your connection and try again.'
  return (
    <div className="adm-error-panel" role="alert">
      <div className="adm-row">
        <AlertCircle size={20} color="#a01c21" aria-hidden="true" />
        <strong>{title}</strong>
      </div>
      <p className="adm-muted">{message}</p>
      {onRetry && (
        <button type="button" className="adm-btn adm-btn-secondary adm-btn-sm" onClick={onRetry}>
          <RefreshCw size={15} aria-hidden="true" /> Try again
        </button>
      )}
    </div>
  )
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="adm-empty">
      {Icon && (
        <span className="adm-empty-icon">
          <Icon size={25} aria-hidden="true" />
        </span>
      )}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function PageHeader({ title, description, actions }) {
  return (
    <div className="adm-page-head">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="adm-wrap">{actions}</div>}
    </div>
  )
}

export function Field({ label, optional, hint, error, children, className = '' }) {
  return (
    <label className={cn('adm-field', className)}>
      <span className="adm-label">
        <span>{label}</span>
        {optional && <small>Optional</small>}
      </span>
      {children}
      {hint && !error && <span className="adm-hint">{hint}</span>}
      {error && <span className="adm-error-text">{error}</span>}
    </label>
  )
}

export function Switch({ checked, onChange, label, disabled = false }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="adm-switch" onClick={() => onChange(!checked)} />
  )
}

export function Notice({ tone = 'info', children, icon, className = '' }) {
  const Icon = icon || (tone === 'error' ? AlertCircle : tone === 'warn' ? AlertTriangle : tone === 'success' ? CheckCircle2 : Info)
  return (
    <div className={cn('adm-notice', `adm-notice--${tone}`, className)} role={tone === 'error' ? 'alert' : undefined}>
      <Icon size={18} aria-hidden="true" />
      <div>{children}</div>
    </div>
  )
}

export function Avatar({ name }) {
  return (
    <span className="adm-avatar" aria-hidden="true">
      {initials(name)}
    </span>
  )
}

export function InlineSpinner({ size = 16 }) {
  return <LoaderCircle size={size} className="adm-spin-icon" aria-hidden="true" style={{ animation: 'adm-spin .75s linear infinite' }} />
}

/** Normalizes the QR payload from Supabase Auth (raw SVG, data URL, or base64 PNG). */
export function qrSource(qrCode) {
  if (!qrCode) return ''
  const raw = String(qrCode).trim()
  if (raw.startsWith('data:')) return raw
  if (raw.startsWith('<svg') || raw.startsWith('<?xml')) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(raw)}`
  return `data:image/png;base64,${raw}`
}

export function RecoveryCodes({ codes, onSaved, busy = false }) {
  if (!codes?.length) return null
  return (
    <div className="adm-stack">
      <Notice tone="warn">Save these recovery codes somewhere private, like a password manager or printed paper. Each code works once. They will not be shown again.</Notice>
      <div className="adm-codes-grid">
        {codes.map((code) => (
          <span key={code} className="adm-code-chip">
            {code}
          </span>
        ))}
      </div>
      <div className="adm-wrap">
        <button
          type="button"
          className="adm-btn adm-btn-secondary adm-btn-sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(codes.join('\n'))
            } catch {
              // Clipboard can be blocked by browser permissions; codes remain visible.
            }
          }}
        >
          Copy codes
        </button>
        <button type="button" className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => window.print()}>
          Print
        </button>
      </div>
      {onSaved && (
        <button type="button" className="adm-btn adm-btn-primary adm-btn-wide" onClick={onSaved} disabled={busy}>
          {busy ? 'Working…' : 'I have saved these codes'}
        </button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Data loading hook
// ---------------------------------------------------------------------------
export function useAsyncData(loader, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null })
  const [tick, setTick] = useState(0)
  const loaderRef = useRef(loader)
  loaderRef.current = loader

  useEffect(() => {
    let active = true
    setState((prev) => ({ ...prev, loading: true, error: null }))
    Promise.resolve()
      .then(() => loaderRef.current())
      .then((data) => {
        if (active) setState({ data, loading: false, error: null })
      })
      .catch((error) => {
        if (!active || error?.name === 'AbortError') return
        if (error?.status === 401) return
        setState({ data: null, loading: false, error })
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  const setData = useCallback((updater) => {
    setState((prev) => ({ ...prev, data: typeof updater === 'function' ? updater(prev.data) : updater }))
  }, [])
  return { ...state, reload, setData }
}
