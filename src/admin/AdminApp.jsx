import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Bell,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  LogOut,
  Mail,
  Menu,
  Package,
  Settings,
  ShieldCheck,
  Smartphone,
  Users,
  X,
} from 'lucide-react'
import { get, post } from './api'
import { FullLoader, Modal, Notice, RecoveryCodes, ToastProvider, cn, formatRelative } from './ui'
import DashboardPage from './pages/DashboardPage'
import UnitsPage from './pages/UnitsPage'
import ReservationsPage from './pages/ReservationsPage'
import CustomersPage from './pages/CustomersPage'
import SettingsPage from './pages/SettingsPage'
import './admin.css'

const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'))

const NAV = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/admin/units', label: 'Storage Units', icon: Package },
  { to: '/admin/reservations', label: 'Reservations', icon: CalendarCheck },
  { to: '/admin/customers', label: 'Customers', icon: Users },
  { to: '/admin/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
]

const TITLES = {
  '/admin/dashboard': 'Dashboard',
  '/admin/units': 'Storage Units',
  '/admin/reservations': 'Reservations',
  '/admin/customers': 'Customers',
  '/admin/analytics': 'Analytics',
  '/admin/settings': 'Settings',
}

// ---------------------------------------------------------------------------
// Auth provider
// ---------------------------------------------------------------------------
const AuthContext = createContext(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

const EMPTY_STATE = {
  loading: true,
  configured: false,
  bootError: null,
  user: null,
  expiresAt: null,
  idleExpiresAt: null,
  recoveryCodes: null,
  expired: false,
}

function AuthProvider({ children }) {
  const [state, setState] = useState(EMPTY_STATE)
  const expiringRef = useRef(false)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const cfg = await get('/auth/config')
        if (!active) return
        if (!cfg.configured) {
          setState({ ...EMPTY_STATE, loading: false, configured: false })
          return
        }
        try {
          const session = await get('/auth/session')
          if (!active) return
          setState({
            ...EMPTY_STATE,
            loading: false,
            configured: true,
            user: session.user,
            expiresAt: session.expiresAt,
            idleExpiresAt: session.idleExpiresAt,
          })
        } catch (error) {
          if (!active) return
          setState({ ...EMPTY_STATE, loading: false, configured: true })
        }
      } catch (error) {
        if (!active) return
        setState({ ...EMPTY_STATE, loading: false, configured: false, bootError: error })
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const establish = useCallback((payload) => {
    expiringRef.current = false
    setState((prev) => ({
      ...prev,
      loading: false,
      configured: true,
      user: payload.user,
      expiresAt: payload.expiresAt,
      idleExpiresAt: payload.idleExpiresAt,
      recoveryCodes: payload.recoveryCodes || null,
      expired: false,
    }))
  }, [])

  const refreshSession = useCallback(async () => {
    const session = await get('/auth/session')
    setState((prev) => ({
      ...prev,
      user: session.user,
      expiresAt: session.expiresAt,
      idleExpiresAt: session.idleExpiresAt,
    }))
    return session
  }, [])

  const logout = useCallback(async () => {
    try {
      await post('/auth/logout')
    } catch {
      // The cookie is cleared by the server even when the session had already ended.
    }
    expiringRef.current = false
    setState((prev) => ({ ...prev, user: null, expiresAt: null, idleExpiresAt: null, recoveryCodes: null, expired: false }))
  }, [])

  const acknowledgeRecoveryCodes = useCallback(() => {
    setState((prev) => ({ ...prev, recoveryCodes: null }))
  }, [])

  useEffect(() => {
    const onUnauthorized = () => {
      expiringRef.current = false
      setState((prev) => (prev.user ? { ...prev, user: null, expiresAt: null, idleExpiresAt: null, recoveryCodes: null, expired: true } : prev))
    }
    const onActivity = (event) => {
      const idleMinutes = Number(event.detail?.idleMinutes) || 30
      setState((prev) => {
        if (!prev.user) return prev
        const absolute = new Date(prev.expiresAt).getTime()
        const next = Math.min(absolute, Date.now() + idleMinutes * 60000)
        return { ...prev, idleExpiresAt: new Date(next).toISOString() }
      })
    }
    window.addEventListener('admin:unauthorized', onUnauthorized)
    window.addEventListener('admin:activity', onActivity)
    return () => {
      window.removeEventListener('admin:unauthorized', onUnauthorized)
      window.removeEventListener('admin:activity', onActivity)
    }
  }, [])

  // End the local session when the idle or absolute deadline passes.
  useEffect(() => {
    if (!state.user) return undefined
    const check = () => {
      const idle = new Date(state.idleExpiresAt || 0).getTime()
      const absolute = new Date(state.expiresAt || 0).getTime()
      const deadline = Math.min(idle, absolute)
      if (deadline && deadline <= Date.now() && !expiringRef.current) {
        expiringRef.current = true
        setState((prev) => ({ ...prev, user: null, expiresAt: null, idleExpiresAt: null, recoveryCodes: null, expired: true }))
      }
    }
    check()
    const timer = setInterval(check, 5000)
    return () => clearInterval(timer)
  }, [state.user, state.idleExpiresAt, state.expiresAt])

  const value = useMemo(
    () => ({ ...state, establish, refreshSession, logout, acknowledgeRecoveryCodes }),
    [state, establish, refreshSession, logout, acknowledgeRecoveryCodes],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// ---------------------------------------------------------------------------
// Auth screen building blocks
// ---------------------------------------------------------------------------
function Brand() {
  return (
    <div className="adm-auth-brand">
      <img src="/schultz-logo-mark.png" alt="Schultz Storage" width="900" height="316" />
      <span>
        Owner
        <br />
        Admin
      </span>
    </div>
  )
}

function AuthCard({ title, lead, children, aside, wide = false }) {
  return (
    <div className="adm-root adm-auth">
      <div className={cn('adm-auth-card', wide && 'adm-auth-card--wide')}>
        <Brand />
        <h1>{title}</h1>
        {lead && <p className="adm-auth-lead">{lead}</p>}
        {children}
        {aside && <div className="adm-auth-aside">{aside}</div>}
      </div>
    </div>
  )
}

function PasswordInput({ id, value, onChange, autoComplete, placeholder, name = 'password', ...rest }) {
  const [show, setShow] = useState(false)
  return (
    <div className="adm-input-wrap">
      <input
        id={id}
        name={name}
        type={show ? 'text' : 'password'}
        className="adm-input"
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
        placeholder={placeholder}
        {...rest}
      />
      <button type="button" className="adm-input-action" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow((s) => !s)}>
        {show ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  )
}

function passwordChecks(password) {
  const value = String(password || '')
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(value)).length
  return {
    length: value.length >= 12 && value.length <= 128,
    classes: classes >= 3,
    classesCount: classes,
  }
}

function PasswordRequirements({ password }) {
  const checks = passwordChecks(password)
  const rows = [
    [checks.length, 'At least 12 characters'],
    [checks.classes, 'At least 3 of: lowercase, uppercase, number, symbol'],
  ]
  return (
    <ul className="adm-password-rules" aria-label="Password requirements">
      {rows.map(([met, label]) => (
        <li key={label} className={cn(met && 'met')}>
          {met ? <CheckCircle2 size={14} aria-hidden="true" /> : <span style={{ width: 14, height: 14, borderRadius: '50%', border: '1.5px solid currentColor', display: 'inline-block' }} aria-hidden="true" />}
          {label}
        </li>
      ))}
    </ul>
  )
}

function NotConfiguredScreen() {
  const auth = useAuth()
  return (
    <div className="adm-root adm-auth">
      <div className="adm-auth-card adm-auth-card--wide">
        <Brand />
        {auth.bootError ? (
          <>
            <h1>Admin server is not reachable</h1>
            <p className="adm-auth-lead">We could not reach the admin API. Check your connection, then try again.</p>
            <Notice tone="error">{auth.bootError.message || 'The server did not answer.'}</Notice>
            <button type="button" className="adm-btn adm-btn-primary adm-btn-wide adm-mt-6" onClick={() => window.location.reload()}>
              Try again
            </button>
          </>
        ) : (
          <>
            <h1>Connect the admin backend</h1>
            <p className="adm-auth-lead">
              The owner dashboard is built, but this copy of the site is not connected to Supabase yet. Nothing is shown here without a real, secure
              connection.
            </p>
            <div className="adm-stack">
              <ol className="adm-stack-sm" style={{ paddingLeft: 20, lineHeight: 1.65 }}>
                <li>Create a free Supabase project.</li>
                <li>
                  Apply the SQL files in <span className="adm-inline-code">supabase/migrations</span> in order.
                </li>
                <li>
                  Add the server environment variables from <span className="adm-inline-code">.env.example</span> in your free hosting provider.
                </li>
                <li>
                  Run <span className="adm-inline-code">npm run provision:admin</span> to create your private one-time setup link.
                </li>
              </ol>
              <Notice tone="info">Full instructions are in docs/SETUP.md in the project repository.</Notice>
            </div>
            <Link to="/" className="adm-btn adm-btn-secondary adm-btn-wide adm-mt-6">
              <ArrowLeft size={16} aria-hidden="true" /> Back to the public website
            </Link>
          </>
        )}
      </div>
    </div>
  )
}

function MfaCodeForm({ factorId, onVerified, onStartOver, startOverLabel = 'Start over', onUseRecovery }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    if (!/^\d{6,8}$/.test(code.trim())) {
      setError('Enter the 6-digit code from your authenticator app.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await post('/auth/mfa/verify', { factorId, code: code.trim() })
      await onVerified(result)
    } catch (err) {
      setError(err.message || 'That code did not work. Try again.')
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="adm-stack">
      {error && <Notice tone="error">{error}</Notice>}
      <label className="adm-field">
        <span className="adm-label">Authenticator code</span>
        <input
          className="adm-input"
          style={{ fontSize: 22, letterSpacing: '0.22em', fontVariantNumeric: 'tabular-nums' }}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="000000"
          autoFocus
          aria-label="Authenticator code"
        />
        <span className="adm-hint">Open your authenticator app and type the current code for Schultz Storage.</span>
      </label>
      <button type="submit" className="adm-btn adm-btn-primary adm-btn-wide" disabled={busy}>
        {busy ? 'Checking…' : 'Verify and sign in'}
      </button>
      <div className="adm-row-between">
        {onUseRecovery ? (
          <button type="button" className="adm-link" onClick={onUseRecovery}>
            Use a recovery code instead
          </button>
        ) : (
          <span />
        )}
        {onStartOver && (
          <button type="button" className="adm-link" onClick={onStartOver}>
            {startOverLabel}
          </button>
        )}
      </div>
    </form>
  )
}

function qrSource(qrCode) {
  if (!qrCode) return ''
  const raw = String(qrCode).trim()
  if (raw.startsWith('data:')) return raw
  if (raw.startsWith('<svg') || raw.startsWith('<?xml')) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(raw)}`
  return `data:image/png;base64,${raw}`
}

function MfaEnrollFlow({ onVerified, onStartOver, onSwitchToMfa }) {
  const [enrollment, setEnrollment] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [verifyError, setVerifyError] = useState(null)
  const [copied, setCopied] = useState(false)
  const [loading, setLoading] = useState(true)

  const loadEnrollment = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await post('/auth/mfa/enroll')
      setEnrollment(data)
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadEnrollment()
  }, [loadEnrollment])

  async function verify(event) {
    event.preventDefault()
    if (!/^\d{6,8}$/.test(code.trim())) {
      setVerifyError('Enter the 6-digit code shown in your authenticator app.')
      return
    }
    setBusy(true)
    setVerifyError(null)
    try {
      const result = await post('/auth/mfa/verify', { factorId: enrollment.factorId, code: code.trim() })
      await onVerified(result)
    } catch (err) {
      setVerifyError(err.message || 'That code did not work. Try again.')
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <FullLoader label="Preparing your authenticator setup…" />

  if (error) {
    const alreadyEnrolled = error.code === 'mfa_already_enrolled'
    return (
      <div className="adm-stack">
        <Notice tone={alreadyEnrolled ? 'info' : 'error'}>
          {alreadyEnrolled ? 'An authenticator app is already set up for this account.' : error.message || 'We could not start authenticator setup.'}
        </Notice>
        <div className="adm-wrap">
          {alreadyEnrolled && onSwitchToMfa && (
            <button type="button" className="adm-btn adm-btn-primary" onClick={onSwitchToMfa}>
              Enter authenticator code
            </button>
          )}
          {error.code === 'login_expired' ? (
            <button type="button" className="adm-btn adm-btn-primary" onClick={onStartOver}>
              Start over
            </button>
          ) : (
            !alreadyEnrolled && (
              <button type="button" className="adm-btn adm-btn-primary" onClick={loadEnrollment}>
                Try again
              </button>
            )
          )}
          {onStartOver && !alreadyEnrolled && error.code !== 'login_expired' && (
            <button type="button" className="adm-btn adm-btn-secondary" onClick={onStartOver}>
              Start over
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="adm-stack">
      <Notice tone="info" icon={Smartphone}>
        <strong>Set up two-step verification.</strong> Scan this code with an authenticator app such as Google Authenticator, 1Password, or Authy. You
        will need it each time you sign in.
      </Notice>
      <div className="adm-qr">
        <img src={qrSource(enrollment.qrCode)} alt="QR code for authenticator app setup" width="210" height="210" />
      </div>
      <div>
        <p className="adm-label" style={{ marginBottom: 6 }}>
          Can’t scan it? Type this setup key
        </p>
        <div className="adm-secret">
          <span style={{ flex: 1 }}>{enrollment.secret}</span>
          <button
            type="button"
            className="adm-btn adm-btn-secondary adm-btn-sm adm-btn-icon"
            aria-label="Copy setup key"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(enrollment.secret)
                setCopied(true)
                setTimeout(() => setCopied(false), 2000)
              } catch {
                // Clipboard access can be blocked by the browser; the key stays visible.
              }
            }}
          >
            {copied ? <CheckCircle2 size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          </button>
        </div>
      </div>
      <form onSubmit={verify} noValidate className="adm-stack">
        {verifyError && <Notice tone="error">{verifyError}</Notice>}
        <label className="adm-field">
          <span className="adm-label">Code from your app</span>
          <input
            className="adm-input"
            style={{ fontSize: 22, letterSpacing: '0.22em', fontVariantNumeric: 'tabular-nums' }}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            aria-label="Code from your authenticator app"
          />
        </label>
        <button type="submit" className="adm-btn adm-btn-primary adm-btn-wide" disabled={busy}>
          {busy ? 'Verifying…' : 'Verify and finish setup'}
        </button>
        {onStartOver && (
          <button type="button" className="adm-link" onClick={onStartOver} style={{ justifySelf: 'center' }}>
            Start over
          </button>
        )}
      </form>
    </div>
  )
}

function RecoveryCodeForm({ onDone, onBack }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    if (code.trim().length < 6) {
      setError('Enter one of your saved recovery codes.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await post('/auth/recovery/use', { code: code.trim() })
      onDone(result)
    } catch (err) {
      setError(err.message || 'That recovery code did not work.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="adm-stack">
      <Notice tone="warn">
        Using a recovery code turns off your current authenticator. You will set up a new authenticator right after signing in.
      </Notice>
      {error && <Notice tone="error">{error}</Notice>}
      <label className="adm-field">
        <span className="adm-label">Recovery code</span>
        <input
          className="adm-input adm-mono"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 32))}
          autoComplete="off"
          autoCapitalize="characters"
          placeholder="ABCDE-FGHJK"
          autoFocus
          aria-label="Recovery code"
        />
        <span className="adm-hint">Enter one of the 10 single-use codes you saved when you set up two-step verification.</span>
      </label>
      <button type="submit" className="adm-btn adm-btn-primary adm-btn-wide" disabled={busy}>
        {busy ? 'Checking…' : 'Use recovery code'}
      </button>
      <button type="button" className="adm-link" onClick={onBack} style={{ justifySelf: 'center' }}>
        Back to authenticator code
      </button>
    </form>
  )
}

// ---------------------------------------------------------------------------
// Auth screens
// ---------------------------------------------------------------------------
function LoginPage() {
  const auth = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [step, setStep] = useState('boot') // boot | credentials | mfa | enroll | recovery
  const [factorId, setFactorId] = useState(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const expiredNotice = auth.expired || searchParams.get('reason') === 'expired'
  const pendingNotice = searchParams.get('pending') === '1'

  useEffect(() => {
    if (auth.loading || !auth.configured || auth.user) return undefined
    let active = true
    ;(async () => {
      try {
        const pending = await get('/auth/pending')
        if (!active) return
        if (pending.status === 'mfa_required' && pending.factorId) {
          setFactorId(pending.factorId)
          setStep('mfa')
        } else if (pending.status === 'mfa_setup_required') {
          setStep('enroll')
        } else {
          setStep('credentials')
        }
      } catch {
        if (active) setStep('credentials')
      }
    })()
    return () => {
      active = false
    }
    // Only re-check when auth state boundary changes, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.loading, auth.configured, auth.user])

  if (auth.loading) {
    return (
      <div className="adm-root adm-auth">
        <div className="adm-auth-card">
          <FullLoader label="Checking your session…" />
        </div>
      </div>
    )
  }
  if (!auth.configured) return <NotConfiguredScreen />
  if (auth.user) return <Navigate to="/admin" replace />

  async function startOver() {
    try {
      await post('/auth/logout')
    } catch {
      // Ignore; starting over is still safe.
    }
    setStep('credentials')
    setFactorId(null)
    setPassword('')
    setError(null)
  }

  async function submitCredentials(event) {
    event.preventDefault()
    if (!username.trim() || !password) {
      setError('Enter your username and password.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await post('/auth/login', { username: username.trim(), password })
      if (result.status === 'mfa_required') {
        setFactorId(result.factorId)
        setPassword('')
        setStep('mfa')
      } else if (result.status === 'mfa_setup_required') {
        setPassword('')
        setStep('enroll')
      } else {
        setError('Something unexpected happened. Try signing in again.')
      }
    } catch (err) {
      setError(err.message || 'That username or password is not correct.')
    } finally {
      setBusy(false)
    }
  }

  async function handleVerified(result) {
    if (result.status !== 'authenticated') {
      setError('Sign-in did not complete. Please start again.')
      setStep('credentials')
      return
    }
    auth.establish(result)
    navigate('/admin', { replace: true })
  }

  if (step === 'boot') {
    return (
      <div className="adm-root adm-auth">
        <div className="adm-auth-card">
          <FullLoader label="Checking sign-in status…" />
        </div>
      </div>
    )
  }

  if (step === 'enroll') {
    return (
      <AuthCard
        title="Set up your authenticator"
        lead="Your password was accepted. Add a second step so a stolen password alone cannot open the dashboard."
        wide
      >
        <MfaEnrollFlow
          onVerified={handleVerified}
          onStartOver={startOver}
          onSwitchToMfa={async () => {
            try {
              const pending = await get('/auth/pending')
              if (pending.status === 'mfa_required' && pending.factorId) {
                setFactorId(pending.factorId)
                setStep('mfa')
                return
              }
            } catch {
              // Fall through to start over.
            }
            startOver()
          }}
        />
      </AuthCard>
    )
  }

  if (step === 'mfa') {
    return (
      <AuthCard title="Two-step verification" lead="Enter the current code from your authenticator app to finish signing in.">
        <MfaCodeForm
          factorId={factorId}
          onVerified={handleVerified}
          onStartOver={startOver}
          onUseRecovery={() => {
            setError(null)
            setStep('recovery')
          }}
        />
      </AuthCard>
    )
  }

  if (step === 'recovery') {
    return (
      <AuthCard title="Use a recovery code" lead="Lost your authenticator? A saved recovery code gets you back in and lets you set up a new one.">
        <RecoveryCodeForm
          onBack={() => setStep('mfa')}
          onDone={(result) => {
            if (result.status === 'mfa_setup_required') {
              setStep('enroll')
            } else {
              setStep('credentials')
            }
          }}
        />
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title="Owner sign in"
      lead="Manage availability, reservations, and customers for Schultz Storage."
      aside={
        <>
          Public website?{' '}
          <Link to="/" style={{ color: 'var(--adm-ink)', fontWeight: 600 }}>
            Go back
          </Link>
        </>
      }
    >
      <form onSubmit={submitCredentials} noValidate className="adm-stack">
        {expiredNotice && !error && (
          <Notice tone="warn" icon={Clock}>
            Your session ended. Sign in again to continue.
          </Notice>
        )}
        {pendingNotice && !expiredNotice && !error && <Notice tone="success">Your password was updated. Sign in with the new password.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <label className="adm-field">
          <span className="adm-label">Username</span>
          <input
            className="adm-input"
            name="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Your username"
            autoFocus
            aria-label="Username"
          />
        </label>
        <label className="adm-field">
          <span className="adm-label">Password</span>
          <div className="adm-input-wrap">
            <input
              className="adm-input"
              name="password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="Your password"
              aria-label="Password"
            />
            <button
              type="button"
              className="adm-input-action"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((s) => !s)}
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
        </label>
        <button type="submit" className="adm-btn adm-btn-primary adm-btn-wide" disabled={busy}>
          {busy ? (
            <>
              <LoaderCircle size={17} style={{ animation: 'adm-spin .75s linear infinite' }} aria-hidden="true" /> Signing in…
            </>
          ) : (
            <>
              <LogIn size={17} aria-hidden="true" /> Sign in
            </>
          )}
        </button>
        <div className="adm-row-between">
          <Link to="/admin/forgot-password" className="adm-link">
            Forgot password?
          </Link>
          <span className="adm-small adm-muted">Owner access only</span>
        </div>
      </form>
    </AuthCard>
  )
}

function SetupPage() {
  const auth = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''
  const [step, setStep] = useState('form') // form | enroll
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (auth.loading || !auth.configured || auth.user) return undefined
    let active = true
    ;(async () => {
      try {
        const pending = await get('/auth/pending')
        if (active && pending.status === 'mfa_setup_required') setStep('enroll')
      } catch {
        // No pending setup; stay on the form.
      }
    })()
    return () => {
      active = false
    }
  }, [auth.loading, auth.configured, auth.user])

  if (auth.loading) {
    return (
      <div className="adm-root adm-auth">
        <div className="adm-auth-card">
          <FullLoader label="Loading…" />
        </div>
      </div>
    )
  }
  if (!auth.configured) return <NotConfiguredScreen />
  if (auth.user) return <Navigate to="/admin" replace />

  if (step === 'enroll') {
    return (
      <AuthCard title="Set up your authenticator" lead="Your owner account is created. Add two-step verification to finish." wide>
        <MfaEnrollFlow
          onVerified={async (result) => {
            if (result.status === 'authenticated') {
              auth.establish(result)
              navigate('/admin', { replace: true })
            }
          }}
          onStartOver={async () => {
            try {
              await post('/auth/logout')
            } catch {
              // Ignore.
            }
            navigate('/admin/login', { replace: true })
          }}
        />
      </AuthCard>
    )
  }

  if (!token) {
    return (
      <AuthCard title="Private setup link needed" lead="Owner accounts can’t be created from the public website.">
        <div className="adm-stack">
          <Notice tone="info" icon={KeyRound}>
            Ask the person who connected Supabase to run <span className="adm-inline-code">npm run provision:admin</span> and open the private link it
            prints. It works once.
          </Notice>
          <Link to="/admin/login" className="adm-btn adm-btn-primary adm-btn-wide">
            Go to sign in
          </Link>
        </div>
      </AuthCard>
    )
  }

  async function submit(event) {
    event.preventDefault()
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username.trim().toLowerCase())) {
      setError('Username must be 3–32 characters: letters, numbers, dots, dashes or underscores.')
      return
    }
    const checks = passwordChecks(password)
    if (!checks.length) {
      setError('Use a password between 12 and 128 characters.')
      return
    }
    if (!checks.classes) {
      setError('Mix at least three of: lowercase, uppercase, numbers, symbols.')
      return
    }
    if (password !== confirm) {
      setError('The two passwords do not match.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await post('/auth/setup', { token, username: username.trim().toLowerCase(), password })
      if (result.status === 'mfa_setup_required') {
        setPassword('')
        setConfirm('')
        setStep('enroll')
      } else {
        setError('Setup did not complete as expected. Try again.')
      }
    } catch (err) {
      setError(err.message || 'Setup could not be completed. The link may have expired.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthCard
      title="Create your owner account"
      lead="Choose your own username and password. Nobody else sees them, and this private link only works once."
      wide
    >
      <form onSubmit={submit} noValidate className="adm-stack">
        {error && <Notice tone="error">{error}</Notice>}
        <label className="adm-field">
          <span className="adm-label">Username</span>
          <input
            className="adm-input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="e.g. schultz-owner"
            autoFocus
            aria-label="Username"
          />
          <span className="adm-hint">3–32 characters: lowercase letters, numbers, dots, dashes or underscores.</span>
        </label>
        <div className="adm-form-grid">
          <label className="adm-field">
            <span className="adm-label">Password</span>
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="Create a strong password"
              aria-label="Password"
            />
          </label>
          <label className="adm-field">
            <span className="adm-label">Confirm password</span>
            <PasswordInput
              name="confirm-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              placeholder="Type it again"
              aria-label="Confirm password"
            />
          </label>
        </div>
        <PasswordRequirements password={password} />
        <button type="submit" className="adm-btn adm-btn-primary adm-btn-wide" disabled={busy}>
          {busy ? 'Creating your account…' : 'Continue to authenticator setup'}
        </button>
        <p className="adm-hint" style={{ textAlign: 'center' }}>
          Next you will scan a code with an authenticator app and save 10 recovery codes.
        </p>
      </form>
    </AuthCard>
  )
}

function ForgotPasswordPage() {
  const auth = useAuth()
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  if (auth.loading) {
    return (
      <div className="adm-root adm-auth">
        <div className="adm-auth-card">
          <FullLoader label="Loading…" />
        </div>
      </div>
    )
  }
  if (!auth.configured) return <NotConfiguredScreen />

  async function submit(event) {
    event.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Enter the email address on the owner account.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await post('/auth/forgot-password', { email: email.trim().toLowerCase() })
      setMessage(result.message || 'If that email belongs to the owner account, a reset link is on its way.')
    } catch (err) {
      setError(err.message || 'We could not send the reset email right now. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthCard title="Reset your password" lead="Enter the owner account email and we’ll send a reset link. For your safety, we show the same message whether or not the email matches.">
      {message ? (
        <div className="adm-stack">
          <Notice tone="success" icon={Mail}>
            {message}
          </Notice>
          <p className="adm-hint">
            The link expires shortly. If email delivery is not configured yet, ask your administrator for help. After resetting, you will still need
            your authenticator app to sign in.
          </p>
          <Link to="/admin/login" className="adm-btn adm-btn-primary adm-btn-wide">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="adm-stack">
          {error && <Notice tone="error">{error}</Notice>}
          <label className="adm-field">
            <span className="adm-label">Owner email</span>
            <div className="adm-input-wrap">
              <input
                className="adm-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                placeholder="owner@example.com"
                autoFocus
                aria-label="Owner email"
              />
            </div>
          </label>
          <button type="submit" className="adm-btn adm-btn-primary adm-btn-wide" disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
          <Link to="/admin/login" className="adm-link" style={{ justifySelf: 'center' }}>
            Back to sign in
          </Link>
        </form>
      )}
    </AuthCard>
  )
}

function ResetPasswordPage() {
  const auth = useAuth()
  const [searchParams] = useSearchParams()
  const tokenHash = searchParams.get('token_hash') || searchParams.get('token') || ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  if (auth.loading) {
    return (
      <div className="adm-root adm-auth">
        <div className="adm-auth-card">
          <FullLoader label="Loading…" />
        </div>
      </div>
    )
  }
  if (!auth.configured) return <NotConfiguredScreen />

  if (!tokenHash) {
    return (
      <AuthCard title="Reset link incomplete" lead="This link does not include a reset code. Request a fresh link and open it from your email.">
        <Link to="/admin/forgot-password" className="adm-btn adm-btn-primary adm-btn-wide">
          Request a new link
        </Link>
      </AuthCard>
    )
  }

  if (done) {
    return (
      <AuthCard title="Password updated" lead="Your password was changed and all previous sessions were signed out.">
        <div className="adm-stack">
          <Notice tone="success" icon={CheckCircle2}>
            Sign in with your new password. You will still need your authenticator app.
          </Notice>
          <Link to="/admin/login" className="adm-btn adm-btn-primary adm-btn-wide">
            Go to sign in
          </Link>
        </div>
      </AuthCard>
    )
  }

  async function submit(event) {
    event.preventDefault()
    const checks = passwordChecks(password)
    if (!checks.length) {
      setError('Use a password between 12 and 128 characters.')
      return
    }
    if (!checks.classes) {
      setError('Mix at least three of: lowercase, uppercase, numbers, symbols.')
      return
    }
    if (password !== confirm) {
      setError('The two passwords do not match.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await post('/auth/reset-password', { tokenHash, password })
      setPassword('')
      setConfirm('')
      setDone(true)
    } catch (err) {
      setError(err.message || 'This reset link is invalid or has expired. Request a new one.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthCard title="Choose a new password" lead="Pick a strong password you have not used before. Resetting your password signs out every device." wide>
      <form onSubmit={submit} noValidate className="adm-stack">
        {error && <Notice tone="error">{error}</Notice>}
        <div className="adm-form-grid">
          <label className="adm-field">
            <span className="adm-label">New password</span>
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="Create a strong password"
              aria-label="New password"
            />
          </label>
          <label className="adm-field">
            <span className="adm-label">Confirm new password</span>
            <PasswordInput
              name="confirm-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              placeholder="Type it again"
              aria-label="Confirm new password"
            />
          </label>
        </div>
        <PasswordRequirements password={password} />
        <button type="submit" className="adm-btn adm-btn-primary adm-btn-wide" disabled={busy}>
          {busy ? 'Updating password…' : 'Update password'}
        </button>
        <Link to="/admin/forgot-password" className="adm-link" style={{ justifySelf: 'center' }}>
          Request a new link
        </Link>
      </form>
    </AuthCard>
  )
}

// ---------------------------------------------------------------------------
// Protected shell
// ---------------------------------------------------------------------------
function ProtectedRoute() {
  const auth = useAuth()
  if (auth.loading) {
    return (
      <div className="adm-root adm-auth">
        <div className="adm-auth-card">
          <FullLoader label="Checking your session…" />
        </div>
      </div>
    )
  }
  if (!auth.configured) return <NotConfiguredScreen />
  if (!auth.user) return <Navigate to={auth.expired ? '/admin/login?reason=expired' : '/admin/login'} replace />
  return <Outlet />
}

function useRemaining(deadline) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10000)
    return () => clearInterval(timer)
  }, [])
  if (!deadline) return null
  return new Date(deadline).getTime() - now
}

function SessionBanner() {
  const auth = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const idle = auth.idleExpiresAt ? new Date(auth.idleExpiresAt).getTime() : Infinity
  const absolute = auth.expiresAt ? new Date(auth.expiresAt).getTime() : Infinity
  const deadline = Math.min(idle, absolute)
  const remaining = useRemaining(Number.isFinite(deadline) ? deadline : null)
  if (remaining == null || remaining > 2 * 60 * 1000) return null
  const minutes = Math.max(0, Math.ceil(remaining / 60000))
  const idleEnding = idle <= absolute

  async function stay() {
    setBusy(true)
    setError(null)
    try {
      await auth.refreshSession()
    } catch (err) {
      if (err?.status === 401) {
        // The provider handles the redirect to sign in.
        return
      }
      setError(err?.message || 'Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="adm-session-banner" role="status">
      <span>
        <Clock size={16} aria-hidden="true" style={{ verticalAlign: '-3px', marginRight: 7 }} />
        {remaining <= 0
          ? 'Your session has ended. Sign in again to continue.'
          : idleEnding
            ? `You’ll be signed out in about ${minutes} minute${minutes === 1 ? '' : 's'} because you’ve been inactive.`
            : `Your session ends in about ${minutes} minute${minutes === 1 ? '' : 's'}.`}
        {error ? ` ${error}` : ''}
      </span>
      {remaining > 0 && (
        <button type="button" className="adm-btn adm-btn-primary adm-btn-sm" onClick={stay} disabled={busy}>
          {busy ? 'Checking…' : 'Stay signed in'}
        </button>
      )}
    </div>
  )
}

function NotificationIcon({ type }) {
  if (type === 'reservation') return <CalendarCheck size={17} aria-hidden="true" />
  if (type === 'waitlist') return <Clock size={17} aria-hidden="true" />
  if (type === 'low_availability') return <AlertCircle size={17} aria-hidden="true" />
  if (type === 'move_in') return <KeyRound size={17} aria-hidden="true" />
  if (type === 'payment') return <CheckCircle2 size={17} aria-hidden="true" />
  return <Bell size={17} aria-hidden="true" />
}

function NotificationsMenu() {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const wrapRef = useRef(null)
  const navigate = useNavigate()
  const location = useLocation()

  const load = useCallback(async () => {
    try {
      const data = await get('/admin/notifications?limit=20')
      setItems(data.notifications || [])
      setUnread(data.unreadCount || 0)
      setError(null)
    } catch (err) {
      if (err?.status !== 401) setError(err?.message || 'Notifications could not be loaded.')
    }
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(load, 30000)
    return () => clearInterval(timer)
  }, [load])

  useEffect(() => {
    load()
  }, [location.pathname, load])

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  async function markAll() {
    if (unread === 0) return
    setBusy(true)
    try {
      const data = await post('/admin/notifications/read', { all: true })
      setUnread(data.unreadCount || 0)
      setItems(data.notifications || [])
    } catch (err) {
      setError(err?.message || 'Could not mark notifications as read.')
    } finally {
      setBusy(false)
    }
  }

  async function openItem(item) {
    if (!item.readAt) {
      setItems((list) => list.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)))
      setUnread((count) => Math.max(0, count - 1))
      try {
        await post('/admin/notifications/read', { ids: [item.id] })
      } catch {
        // Reloading notifications will correct the state if this failed.
      }
    }
    setOpen(false)
    if (item.link && String(item.link).startsWith('/admin')) navigate(item.link)
  }

  return (
    <div className="adm-notif-wrap" ref={wrapRef}>
      <button
        type="button"
        className="adm-icon-btn"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v)
          if (!open) setLoading(true)
          load().finally(() => setLoading(false))
        }}
      >
        <Bell size={21} aria-hidden="true" />
        {unread > 0 && <span className="adm-count-badge">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="adm-notif-panel" role="dialog" aria-label="Notifications">
          <div className="adm-notif-head">
            <h3>Notifications</h3>
            <button type="button" className="adm-link adm-small" onClick={markAll} disabled={busy || unread === 0}>
              {busy ? 'Saving…' : 'Mark all as read'}
            </button>
          </div>
          {error && (
            <div style={{ padding: 14 }}>
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          {!error && items.length === 0 && (
            <div className="adm-empty" style={{ padding: '28px 18px' }}>
              <span className="adm-empty-icon" style={{ width: 46, height: 46, borderRadius: 14 }}>
                <Bell size={20} aria-hidden="true" />
              </span>
              <h3>All caught up</h3>
              <p>New requests, waitlist sign-ups, and low-availability alerts will show up here.</p>
            </div>
          )}
          {!error &&
            items.map((item) => (
              <button key={item.id} type="button" className={cn('adm-notif-item', !item.readAt && 'unread')} onClick={() => openItem(item)}>
                <span className="adm-notif-dot" aria-hidden="true" />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="adm-notif-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <NotificationIcon type={item.type} />
                    {item.title}
                  </span>
                  {item.body && <span className="adm-notif-body" style={{ display: 'block' }}>{item.body}</span>}
                  <span className="adm-notif-time" style={{ display: 'block' }}>
                    {formatRelative(item.createdAt)}
                  </span>
                </span>
              </button>
            ))}
        </div>
      )}
    </div>
  )
}

function AdminShell() {
  const auth = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [navOpen, setNavOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const title = TITLES[location.pathname.replace(/\/+$/, '')] || 'Owner Dashboard'
  const today = useMemo(() => new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }), [])

  useEffect(() => {
    setNavOpen(false)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }, [location.pathname])

  useEffect(() => {
    document.title = `${title} · Schultz Storage Admin`
    return () => {
      document.title = 'Schultz Storage'
    }
  }, [title])

  async function signOut() {
    setSigningOut(true)
    await auth.logout()
    setSigningOut(false)
    navigate('/admin/login', { replace: true })
  }

  return (
    <div className="adm-root adm-shell">
      <a href="#adm-content" className="adm-sr-only">
        Skip to content
      </a>
      {navOpen && <button type="button" className="adm-overlay-nav" aria-label="Close navigation" onClick={() => setNavOpen(false)} />}
      <aside className={cn('adm-sidebar', navOpen && 'adm-sidebar--open')} aria-label="Admin navigation">
        <div className="adm-brand">
          <img src="/schultz-logo-mark.png" alt="Schultz Storage" width="900" height="316" />
          <div className="adm-brand-text">
            <strong>Schultz Storage</strong>
            <span>Owner Admin</span>
          </div>
        </div>
        <nav className="adm-nav" aria-label="Sections">
          <span className="adm-nav-label">Manage</span>
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => cn('adm-nav-link', isActive && 'active')}>
              <Icon size={20} aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="adm-sidebar-foot">
          <strong>{auth.user?.displayName || 'Owner'}</strong>
          Signed in securely.
          <br />
          <Link to="/" style={{ color: 'rgba(255,255,255,.8)', textDecoration: 'underline', textUnderlineOffset: 2 }}>
            View public website
          </Link>
        </div>
      </aside>

      <div className="adm-main">
        <header className="adm-header">
          <button type="button" className="adm-icon-btn adm-menu-btn" aria-label="Open navigation" aria-expanded={navOpen} onClick={() => setNavOpen(true)}>
            <Menu size={22} aria-hidden="true" />
          </button>
          <div style={{ minWidth: 0 }}>
            <h1 className="adm-header-title">{title}</h1>
            <p className="adm-header-sub">{today}</p>
          </div>
          <div className="adm-header-actions">
            <NotificationsMenu />
            <div className="adm-header-user">
              <strong>{auth.user?.displayName || auth.user?.username || 'Owner'}</strong>
              <span>@{auth.user?.username || 'owner'}</span>
            </div>
            <button type="button" className="adm-btn adm-btn-secondary adm-logout-btn" onClick={signOut} disabled={signingOut} aria-label="Sign out">
              <LogOut size={17} aria-hidden="true" />
              <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
            </button>
          </div>
        </header>
        <SessionBanner />
        <main id="adm-content" className="adm-content">
          <ToastProvider><Outlet /></ToastProvider>
        </main>
      </div>

      <Modal open={Boolean(auth.recoveryCodes)} onClose={() => {}} title="Save your recovery codes" subtitle="These codes are your backup way in if you lose your authenticator app." size="lg">
        <RecoveryCodes codes={auth.recoveryCodes || []} onSaved={auth.acknowledgeRecoveryCodes} />
      </Modal>
    </div>
  )
}

export default function AdminApp() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="login" element={<LoginPage />} />
        <Route path="setup" element={<SetupPage />} />
        <Route path="forgot-password" element={<ForgotPasswordPage />} />
        <Route path="reset-password" element={<ResetPasswordPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AdminShell />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="units" element={<UnitsPage />} />
            <Route path="reservations" element={<ReservationsPage />} />
            <Route path="customers" element={<CustomersPage />} />
            <Route path="analytics" element={<Suspense fallback={<FullLoader label="Loading analytics…" />}><AnalyticsPage /></Suspense>} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </AuthProvider>
  )
}
