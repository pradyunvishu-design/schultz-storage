import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Bell, Building2, CheckCircle2, Copy, DollarSign, Globe, KeyRound, LogOut, Save, ShieldCheck, Smartphone } from 'lucide-react'
import { get, patch, post } from '../api'
import {
  ConfirmDialog,
  ErrorPanel,
  Field,
  Modal,
  Notice,
  PageHeader,
  PageLoader,
  RecoveryCodes,
  Switch,
  fromDateTimeLocal,
  qrSource,
  toDateTimeLocal,
  useAsyncData,
  useToast,
} from '../ui'

function emptyBusiness() {
  return {
    businessName: '',
    street: '',
    cityLine: '',
    phone: '',
    email: '',
    hours: '',
  }
}

function emptySite() {
  return {
    announcement: '',
    announcementActive: false,
    announcementStartsAt: '',
    announcementEndsAt: '',
    holdDays: '7',
    lowAvailabilityThreshold: '2',
    waitlistEnabled: true,
    publicPricingEnabled: true,
    notifyNewReservations: true,
    notifyWaitlist: true,
    notifyLowAvailability: true,
    notifyMoveInReminders: true,
  }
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

function PasswordRules({ password }) {
  const checks = passwordChecks(password)
  const rows = [
    [checks.length, 'At least 12 characters'],
    [checks.classes, 'At least 3 of: lowercase letter, uppercase letter, number, symbol'],
  ]
  return (
    <ul className="adm-password-rules" aria-label="Password requirements">
      {rows.map(([met, label]) => (
        <li key={label} className={met ? 'met' : ''}>
          <span aria-hidden="true" style={{ width: 16, display: 'inline-grid', placeItems: 'center' }}>
            {met ? '✓' : '•'}
          </span>
          {label}
        </li>
      ))}
    </ul>
  )
}

function priceInputValue(cents) {
  if (cents == null || Number.isNaN(Number(cents))) return ''
  const dollars = Number(cents) / 100
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2).replace(/\.?0+$/, '')
}

export default function SettingsPage() {
  const toast = useToast()
  const { data, loading, error, reload } = useAsyncData(() => get('/admin/settings'), [])

  const [business, setBusiness] = useState(emptyBusiness)
  const [site, setSite] = useState(emptySite)
  const [pricingRows, setPricingRows] = useState([])

  const [savingBusiness, setSavingBusiness] = useState(false)
  const [savingSite, setSavingSite] = useState(false)
  const [savingPricing, setSavingPricing] = useState(false)

  const [passwordOpen, setPasswordOpen] = useState(false)
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordError, setPasswordError] = useState(null)

  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false)
  const [regenBusy, setRegenBusy] = useState(false)
  const [recoveryCodes, setRecoveryCodes] = useState(null)

  const [signoutConfirmOpen, setSignoutConfirmOpen] = useState(false)
  const [signoutBusy, setSignoutBusy] = useState(false)

  // Two-step verification toggle (Settings → Account & security).
  const [twoFactorModal, setTwoFactorModal] = useState(null) // null | { step: 'password' } | { step: 'scan', enrollment } | { step: 'codes', codes }
  const [twoFactorBusy, setTwoFactorBusy] = useState(false)
  const [twoFactorError, setTwoFactorError] = useState(null)
  const [twoFactorPassword, setTwoFactorPassword] = useState('')
  const [twoFactorCode, setTwoFactorCode] = useState('')
  const [twoFactorCopied, setTwoFactorCopied] = useState(false)
  const [twoFactorConfirmOpen, setTwoFactorConfirmOpen] = useState(false)
  const [twoFactorDisableBusy, setTwoFactorDisableBusy] = useState(false)

  useEffect(() => {
    if (!data) return
    const s = data.settings || {}
    setBusiness({
      businessName: s.businessName || '',
      street: s.street || '',
      cityLine: s.cityLine || '',
      phone: s.phone || '',
      email: s.email || '',
      hours: s.hours || '',
    })
    setSite({
      announcement: s.announcement || '',
      announcementActive: !!s.announcementActive,
      announcementStartsAt: toDateTimeLocal(s.announcementStartsAt),
      announcementEndsAt: toDateTimeLocal(s.announcementEndsAt),
      holdDays: s.holdDays == null ? '7' : String(s.holdDays),
      lowAvailabilityThreshold: s.lowAvailabilityThreshold == null ? '2' : String(s.lowAvailabilityThreshold),
      waitlistEnabled: !!s.waitlistEnabled,
      publicPricingEnabled: !!s.publicPricingEnabled,
      notifyNewReservations: !!s.notifyNewReservations,
      notifyWaitlist: !!s.notifyWaitlist,
      notifyLowAvailability: !!s.notifyLowAvailability,
      notifyMoveInReminders: !!s.notifyMoveInReminders,
    })
    setPricingRows(
      (data.unitTypes || []).map((type) => ({
        unitTypeId: type.id,
        price: priceInputValue(type.defaultMonthlyPriceCents),
      })),
    )
  }, [data])

  const categoriesById = useMemo(() => {
    const map = new Map()
    for (const cat of data?.categories || []) map.set(cat.id, cat)
    return map
  }, [data])

  const groupedTypes = useMemo(() => {
    const groups = []
    const seen = new Set()
    for (const cat of data?.categories || []) {
      const types = (data?.unitTypes || []).filter((t) => t.categoryId === cat.id)
      if (types.length) {
        groups.push({ id: cat.id, name: cat.name, types })
        seen.add(cat.id)
      }
    }
    const leftovers = (data?.unitTypes || []).filter((t) => !seen.has(t.categoryId))
    if (leftovers.length) groups.push({ id: 'other', name: 'Other types', types: leftovers })
    return groups
  }, [data])

  const pricingValueById = useMemo(() => {
    const map = new Map()
    for (const row of pricingRows) map.set(row.unitTypeId, row.price)
    return map
  }, [pricingRows])

  function setPricingValue(unitTypeId, value) {
    setPricingRows((rows) => rows.map((row) => (row.unitTypeId === unitTypeId ? { ...row, price: value } : row)))
  }

  async function saveBusiness(event) {
    event.preventDefault()
    setSavingBusiness(true)
    try {
      await patch('/admin/settings', {
        businessName: business.businessName.trim(),
        street: business.street.trim(),
        cityLine: business.cityLine.trim(),
        phone: business.phone.trim(),
        email: business.email.trim().toLowerCase(),
        hours: business.hours.trim(),
      })
      toast.success('Business information saved.')
      reload()
    } catch (err) {
      toast.error(err?.message || 'Could not save business information.')
    } finally {
      setSavingBusiness(false)
    }
  }

  async function saveSite(event) {
    event.preventDefault()
    const holdDays = Number(site.holdDays)
    const lowAvailabilityThreshold = Number(site.lowAvailabilityThreshold)
    if (!Number.isInteger(holdDays) || holdDays < 1 || holdDays > 30) {
      toast.error('Hold period must be a whole number from 1 to 30 days.')
      return
    }
    if (!Number.isInteger(lowAvailabilityThreshold) || lowAvailabilityThreshold < 0 || lowAvailabilityThreshold > 100) {
      toast.error('Low-availability threshold must be a whole number from 0 to 100.')
      return
    }
    if (site.announcementActive && !site.announcement.trim()) {
      toast.error('Write an announcement before turning it on.')
      return
    }
    const startsAt = fromDateTimeLocal(site.announcementStartsAt)
    const endsAt = fromDateTimeLocal(site.announcementEndsAt)
    if (startsAt && endsAt && new Date(startsAt) >= new Date(endsAt)) {
      toast.error('Announcement end time must be after the start time.')
      return
    }

    setSavingSite(true)
    try {
      await patch('/admin/settings', {
        announcement: site.announcement.trim() || null,
        announcementActive: !!site.announcementActive,
        announcementStartsAt: startsAt,
        announcementEndsAt: endsAt,
        holdDays,
        lowAvailabilityThreshold,
        waitlistEnabled: !!site.waitlistEnabled,
        publicPricingEnabled: !!site.publicPricingEnabled,
        notifyNewReservations: !!site.notifyNewReservations,
        notifyWaitlist: !!site.notifyWaitlist,
        notifyLowAvailability: !!site.notifyLowAvailability,
        notifyMoveInReminders: !!site.notifyMoveInReminders,
      })
      toast.success('Website and notification settings saved.')
      reload()
    } catch (err) {
      toast.error(err?.message || 'Could not save settings.')
    } finally {
      setSavingSite(false)
    }
  }

  async function savePricing(event) {
    event.preventDefault()
    const prices = []
    for (const type of data?.unitTypes || []) {
      const raw = String(pricingValueById.get(type.id) ?? '').trim()
      if (raw === '') {
        prices.push({ unitTypeId: type.id, defaultMonthlyPriceCents: null })
        continue
      }
      const value = Number(raw)
      if (!Number.isFinite(value) || value < 0) {
        toast.error(`Enter a valid price for ${type.name}, ${type.dims}, or leave it blank.`)
        return
      }
      prices.push({ unitTypeId: type.id, defaultMonthlyPriceCents: Math.round(value * 100) })
    }
    if (prices.length === 0) {
      toast.error('No storage types are available to update.')
      return
    }

    setSavingPricing(true)
    try {
      await post('/admin/settings/pricing', { prices })
      toast.success('Pricing defaults saved.')
      reload()
    } catch (err) {
      toast.error(err?.message || 'Could not save pricing defaults.')
    } finally {
      setSavingPricing(false)
    }
  }

  function openPasswordModal() {
    setPasswordError(null)
    setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
    setPasswordOpen(true)
  }

  function closePasswordModal() {
    if (passwordBusy) return
    setPasswordOpen(false)
    setPasswordError(null)
    setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
  }

  async function submitPasswordChange(event) {
    event.preventDefault()
    const checks = passwordChecks(passwordForm.newPassword)
    if (!passwordForm.currentPassword) {
      setPasswordError('Enter your current password.')
      return
    }
    if (!checks.length || !checks.classes) {
      setPasswordError('Use a new password with at least 12 characters and at least 3 character types.')
      return
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordError('The new passwords do not match.')
      return
    }

    setPasswordBusy(true)
    setPasswordError(null)
    try {
      await post('/auth/password', {
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      })
      toast.success('Password updated. Please sign in again.')
      window.location.assign('/admin/login?pending=1')
    } catch (err) {
      setPasswordError(err?.message || 'Could not change your password.')
    } finally {
      setPasswordBusy(false)
    }
  }

  async function confirmRegenerateCodes() {
    setRegenBusy(true)
    try {
      const result = await post('/auth/recovery-codes/regenerate')
      setRegenConfirmOpen(false)
      setRecoveryCodes(result?.recoveryCodes || [])
      toast.success('New recovery codes are ready. Save them now.')
    } catch (err) {
      toast.error(err?.message || 'Could not generate new recovery codes.')
    } finally {
      setRegenBusy(false)
    }
  }

  async function confirmSignOutAll() {
    setSignoutBusy(true)
    try {
      await post('/auth/signout-all')
      window.location.assign('/admin/login?reason=expired')
    } catch (err) {
      toast.error(err?.message || 'Could not sign out all devices.')
      setSignoutBusy(false)
      setSignoutConfirmOpen(false)
    }
  }

  // --- Two-step verification toggle ----------------------------------------

  function resetTwoFactorModal() {
    setTwoFactorModal(null)
    setTwoFactorError(null)
    setTwoFactorPassword('')
    setTwoFactorCode('')
    setTwoFactorCopied(false)
  }

  function handleTwoFactorToggle(next) {
    if (twoFactorBusy || twoFactorDisableBusy) return
    if (next) {
      setTwoFactorError(null)
      setTwoFactorPassword('')
      setTwoFactorCode('')
      setTwoFactorCopied(false)
      setTwoFactorModal({ step: 'password' })
    } else {
      setTwoFactorConfirmOpen(true)
    }
  }

  function closeTwoFactorModal() {
    if (twoFactorBusy) return
    const wasScanning = twoFactorModal?.step === 'scan'
    resetTwoFactorModal()
    if (wasScanning) {
      // Let the server remove the half-finished authenticator; closing still works if this fails.
      post('/auth/mfa/setup/cancel').catch(() => {})
    }
  }

  async function submitTwoFactorPassword(event) {
    event.preventDefault()
    if (!twoFactorPassword) {
      setTwoFactorError('Enter your password.')
      return
    }
    setTwoFactorBusy(true)
    setTwoFactorError(null)
    try {
      const enrollment = await post('/auth/mfa/setup', { password: twoFactorPassword })
      setTwoFactorPassword('')
      setTwoFactorCode('')
      setTwoFactorCopied(false)
      setTwoFactorModal({ step: 'scan', enrollment })
    } catch (err) {
      setTwoFactorError(err?.message || 'We could not start authenticator setup. Try again.')
    } finally {
      setTwoFactorBusy(false)
    }
  }

  async function submitTwoFactorCode(event) {
    event.preventDefault()
    if (!/^\d{6,8}$/.test(twoFactorCode.trim())) {
      setTwoFactorError('Enter the 6-digit code from your authenticator app.')
      return
    }
    setTwoFactorBusy(true)
    setTwoFactorError(null)
    try {
      const result = await post('/auth/mfa/setup/verify', {
        factorId: twoFactorModal.enrollment.factorId,
        code: twoFactorCode.trim(),
      })
      setTwoFactorCode('')
      setTwoFactorModal({ step: 'codes', codes: result?.recoveryCodes || [] })
    } catch (err) {
      setTwoFactorError(err?.message || 'That code did not work. Check your authenticator and try again.')
      setTwoFactorCode('')
    } finally {
      setTwoFactorBusy(false)
    }
  }

  function finishTwoFactorSetup() {
    resetTwoFactorModal()
    toast.success('Two-step verification is on. Save your recovery codes somewhere safe.')
    reload()
  }

  async function confirmDisableTwoFactor() {
    setTwoFactorDisableBusy(true)
    try {
      await post('/auth/mfa/disable')
      setTwoFactorConfirmOpen(false)
      toast.success('Two-step verification is off. You will only need your password to sign in.')
      reload()
    } catch (err) {
      toast.error(err?.message || 'Could not turn off two-step verification.')
    } finally {
      setTwoFactorDisableBusy(false)
    }
  }

  if (loading) return <PageLoader label="Loading settings…" />
  if (error) return <ErrorPanel error={error} onRetry={reload} title="We could not load settings" />
  if (!data?.settings) return <ErrorPanel error={new Error('Settings data is missing.')} onRetry={reload} title="We could not load settings" />

  const account = data.account || {}
  const twoFactorOn = Boolean(account.mfaEnrolled)
  const recoveryRemaining = Number(account.recoveryCodesRemaining ?? 0)
  const twoFactorStep = twoFactorModal?.step || null
  const twoFactorTitles = {
    password: 'Turn on two-step verification',
    scan: 'Scan this code with your authenticator app',
    codes: 'Save your recovery codes',
  }
  const twoFactorSubtitles = {
    password: 'Confirm your password to start setting up an authenticator app. Your password is only used to verify it is you.',
    scan: 'After scanning, enter the 6-digit code your app shows to finish turning two-step verification on.',
    codes: 'Two-step verification is now on. These 10 codes are your backup way in if you lose your authenticator app.',
  }

  return (
    <div className="adm-stack-lg">
      <PageHeader
        title="Settings"
        description="Manage your business details, website controls, pricing defaults, notifications, and account security."
      />

      <form className="adm-card adm-stack" onSubmit={saveBusiness}>
        <div className="adm-card-head">
          <div>
            <h2>
              <span className="adm-row" style={{ gap: 10 }}>
                <Building2 size={20} aria-hidden="true" /> Business information
              </span>
            </h2>
            <p>This information is used across the dashboard and public website contact details.</p>
          </div>
        </div>

        <div className="adm-form-grid">
          <Field label="Business name">
            <input
              className="adm-input"
              value={business.businessName}
              onChange={(e) => setBusiness((prev) => ({ ...prev, businessName: e.target.value }))}
              autoComplete="organization"
              maxLength={120}
              required
            />
          </Field>
          <Field label="Phone number">
            <input
              className="adm-input"
              value={business.phone}
              onChange={(e) => setBusiness((prev) => ({ ...prev, phone: e.target.value }))}
              autoComplete="tel"
              maxLength={40}
              required
            />
          </Field>
          <Field label="Street address">
            <input
              className="adm-input"
              value={business.street}
              onChange={(e) => setBusiness((prev) => ({ ...prev, street: e.target.value }))}
              autoComplete="address-line1"
              maxLength={160}
              required
            />
          </Field>
          <Field label="City, state, ZIP">
            <input
              className="adm-input"
              value={business.cityLine}
              onChange={(e) => setBusiness((prev) => ({ ...prev, cityLine: e.target.value }))}
              autoComplete="address-level2"
              maxLength={160}
              required
            />
          </Field>
          <Field label="Email address">
            <input
              className="adm-input"
              type="email"
              value={business.email}
              onChange={(e) => setBusiness((prev) => ({ ...prev, email: e.target.value }))}
              autoComplete="email"
              maxLength={254}
              required
            />
          </Field>
          <Field label="Hours">
            <input
              className="adm-input"
              value={business.hours}
              onChange={(e) => setBusiness((prev) => ({ ...prev, hours: e.target.value }))}
              maxLength={240}
              required
              placeholder="For example: Mon–Fri 9:00 AM–5:00 PM"
            />
          </Field>
        </div>

        <div className="adm-row" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="adm-btn adm-btn-primary" disabled={savingBusiness}>
            <Save size={16} aria-hidden="true" /> {savingBusiness ? 'Saving…' : 'Save business info'}
          </button>
        </div>
      </form>

      <form className="adm-card adm-stack" onSubmit={saveSite}>
        <div className="adm-card-head">
          <div>
            <h2>
              <span className="adm-row" style={{ gap: 10 }}>
                <Globe size={20} aria-hidden="true" /> Website & availability
              </span>
            </h2>
            <p>Control what visitors see on the website and how reservations and availability behave.</p>
          </div>
        </div>

        <div className="adm-stack">
          <Field label="Announcement" hint="Shown as a banner on the public website. Keep it short and clear (max 500 characters)." optional>
            <textarea
              className="adm-textarea"
              value={site.announcement}
              onChange={(e) => setSite((prev) => ({ ...prev, announcement: e.target.value }))}
              maxLength={500}
              rows={4}
              placeholder="Example: Office closed Friday for the holiday. Call for gate access help."
            />
          </Field>
          <div className="adm-small adm-muted" style={{ marginTop: -8 }}>
            {site.announcement.length}/500 characters
          </div>

          <div className="adm-switch-row">
            <div>
              <strong>Show announcement on website</strong>
              <span>Turn this on when you want visitors to see the announcement banner.</span>
            </div>
            <Switch
              checked={site.announcementActive}
              onChange={(value) => setSite((prev) => ({ ...prev, announcementActive: value }))}
              label="Show announcement on website"
            />
          </div>

          <div className="adm-form-grid">
            <Field label="Announcement start" hint="Optional. Leave blank to show it right away." optional>
              <input
                className="adm-input"
                type="datetime-local"
                value={site.announcementStartsAt}
                onChange={(e) => setSite((prev) => ({ ...prev, announcementStartsAt: e.target.value }))}
              />
            </Field>
            <Field label="Announcement end" hint="Optional. Leave blank to keep it up until you turn it off." optional>
              <input
                className="adm-input"
                type="datetime-local"
                value={site.announcementEndsAt}
                onChange={(e) => setSite((prev) => ({ ...prev, announcementEndsAt: e.target.value }))}
              />
            </Field>
          </div>

          <div className="adm-form-grid">
            <Field label="Hold period (days)" hint="How long a confirmed reservation holds a unit before it is automatically released.">
              <input
                className="adm-input"
                type="number"
                min={1}
                max={30}
                step={1}
                value={site.holdDays}
                onChange={(e) => setSite((prev) => ({ ...prev, holdDays: e.target.value }))}
                required
              />
            </Field>
            <Field label="Low-availability threshold" hint="Show “limited availability” when available units are at or below this number. Use 0 to turn this off.">
              <input
                className="adm-input"
                type="number"
                min={0}
                max={100}
                step={1}
                value={site.lowAvailabilityThreshold}
                onChange={(e) => setSite((prev) => ({ ...prev, lowAvailabilityThreshold: e.target.value }))}
                required
              />
            </Field>
          </div>

          <div>
            <div className="adm-switch-row">
              <div>
                <strong>Allow public pricing</strong>
                <span>When this is off, prices on the public website show as “Call for pricing.”</span>
              </div>
              <Switch
                checked={site.publicPricingEnabled}
                onChange={(value) => setSite((prev) => ({ ...prev, publicPricingEnabled: value }))}
                label="Allow public pricing"
              />
            </div>
            <div className="adm-switch-row">
              <div>
                <strong>Offer a waitlist when a size is full</strong>
                <span>Let customers join a waitlist when the size they need is not available.</span>
              </div>
              <Switch
                checked={site.waitlistEnabled}
                onChange={(value) => setSite((prev) => ({ ...prev, waitlistEnabled: value }))}
                label="Offer a waitlist when a size is full"
              />
            </div>
          </div>
        </div>

        <hr className="adm-divider" />

        <div className="adm-stack" style={{ gap: 0 }}>
          <div className="adm-card-head" style={{ marginBottom: 4 }}>
            <div>
              <h3>
                <span className="adm-row" style={{ gap: 10 }}>
                  <Bell size={18} aria-hidden="true" /> Notifications
                </span>
              </h3>
              <p>Choose which activity creates alerts for you in the admin dashboard.</p>
            </div>
          </div>

          <div className="adm-switch-row">
            <div>
              <strong>New reservation requests</strong>
              <span>Get notified when a customer submits a new reservation or inquiry.</span>
            </div>
            <Switch
              checked={site.notifyNewReservations}
              onChange={(value) => setSite((prev) => ({ ...prev, notifyNewReservations: value }))}
              label="New reservation requests"
            />
          </div>
          <div className="adm-switch-row">
            <div>
              <strong>New waitlist sign-ups</strong>
              <span>Get notified when someone joins the waitlist for a full size.</span>
            </div>
            <Switch
              checked={site.notifyWaitlist}
              onChange={(value) => setSite((prev) => ({ ...prev, notifyWaitlist: value }))}
              label="New waitlist sign-ups"
            />
          </div>
          <div className="adm-switch-row">
            <div>
              <strong>Low availability alerts</strong>
              <span>Get notified when a storage size is running low.</span>
            </div>
            <Switch
              checked={site.notifyLowAvailability}
              onChange={(value) => setSite((prev) => ({ ...prev, notifyLowAvailability: value }))}
              label="Low availability alerts"
            />
          </div>
          <div className="adm-switch-row">
            <div>
              <strong>Upcoming move-in reminders</strong>
              <span>Get reminders about confirmed move-ins coming up soon.</span>
            </div>
            <Switch
              checked={site.notifyMoveInReminders}
              onChange={(value) => setSite((prev) => ({ ...prev, notifyMoveInReminders: value }))}
              label="Upcoming move-in reminders"
            />
          </div>
        </div>

        <div className="adm-row" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="adm-btn adm-btn-primary" disabled={savingSite}>
            <Save size={16} aria-hidden="true" /> {savingSite ? 'Saving…' : 'Save website settings'}
          </button>
        </div>
      </form>

      <form className="adm-card adm-stack" onSubmit={savePricing}>
        <div className="adm-card-head">
          <div>
            <h2>
              <span className="adm-row" style={{ gap: 10 }}>
                <DollarSign size={20} aria-hidden="true" /> Pricing defaults
              </span>
            </h2>
            <p>Set the usual monthly price for each storage type. These defaults are used when a unit does not have its own price.</p>
          </div>
        </div>

        <Notice tone="info">
          These are defaults shown publicly when no available unit has its own price. Leave blank to show “Call for pricing.” Turning “Allow public pricing” off hides all prices. Individual unit rent is set on Storage Units.
        </Notice>

        {groupedTypes.length === 0 ? (
          <Notice tone="warn">No storage types were found. Add storage types before setting pricing defaults.</Notice>
        ) : (
          <div className="adm-stack">
            {groupedTypes.map((group) => (
              <div key={group.id} className="adm-stack-sm">
                <div>
                  <h3 style={{ fontSize: 16 }}>{group.name}</h3>
                  <p className="adm-small adm-muted">Set a default monthly price for each size in this category.</p>
                </div>
                <div className="adm-grid-2">
                  {group.types.map((type) => (
                    <Field key={type.id} label={`${type.name}, ${type.dims}`} hint="Leave blank for Call for pricing">
                      <div className="adm-input-wrap">
                        <span
                          aria-hidden="true"
                          style={{
                            position: 'absolute',
                            left: 12,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: 'var(--adm-muted)',
                            fontWeight: 600,
                            pointerEvents: 'none',
                          }}
                        >
                          $
                        </span>
                        <input
                          className="adm-input"
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          placeholder="Call for pricing"
                          value={pricingValueById.get(type.id) ?? ''}
                          onChange={(e) => setPricingValue(type.id, e.target.value)}
                          style={{ paddingLeft: 30 }}
                          aria-label={`${type.name}, ${type.dims} default monthly price`}
                        />
                      </div>
                    </Field>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="adm-row" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="adm-btn adm-btn-primary" disabled={savingPricing || (data?.unitTypes || []).length === 0}>
            <Save size={16} aria-hidden="true" /> {savingPricing ? 'Saving…' : 'Save pricing'}
          </button>
        </div>
      </form>

      <div className="adm-card adm-stack">
        <div className="adm-card-head">
          <div>
            <h2>
              <span className="adm-row" style={{ gap: 10 }}>
                <ShieldCheck size={20} aria-hidden="true" /> Account & security
              </span>
            </h2>
            <p>Manage your sign-in security. Your owner account email and name are managed by an administrator.</p>
          </div>
        </div>

        <div className="adm-grid-2">
          <div className="adm-stack-sm">
            <div className="adm-small adm-muted" style={{ fontWeight: 650, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Signed in as</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--adm-ink)' }}>@{account.username || 'owner'}</div>
            <div className="adm-muted">{account.email || 'No email on file'}</div>
            {account.displayName ? <div className="adm-small adm-muted">Display name: {account.displayName}</div> : null}
          </div>

          <div className="adm-stack-sm">
            <div className="adm-twofa-row">
              <div>
                <div style={{ fontWeight: 650 }}>Two-step verification</div>
                <div className="adm-small adm-muted" id="adm-twofa-help">
                  {twoFactorOn
                    ? 'An authenticator app code is required each time you sign in.'
                    : 'Off — your password alone signs you in. Turn it on to require an authenticator code.'}
                </div>
              </div>
              <div className="adm-twofa-control">
                <span className={`adm-badge ${twoFactorOn ? 'adm-badge--green' : 'adm-badge--gray'}`}>{twoFactorOn ? 'On' : 'Off'}</span>
                <Switch
                  checked={twoFactorOn}
                  onChange={handleTwoFactorToggle}
                  label="Two-step verification"
                  disabled={twoFactorBusy || twoFactorDisableBusy}
                />
              </div>
            </div>

            {twoFactorOn ? (
              <>
                <div className="adm-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontWeight: 650 }}>Recovery codes remaining</div>
                    <div className="adm-small adm-muted">Each code can be used once if you lose your authenticator.</div>
                  </div>
                  <span className={`adm-badge ${recoveryRemaining <= 3 ? 'adm-badge--yellow' : 'adm-badge--gray'}`}>
                    {recoveryRemaining} of 10
                  </span>
                </div>

                {recoveryRemaining <= 3 && (
                  <Notice tone="warn">
                    You are running low on recovery codes. Generate new codes now so you are not locked out.
                  </Notice>
                )}
              </>
            ) : (
              <div className="adm-small adm-muted">
                Recovery codes are removed while two-step verification is off. Turning it back on gives you 10 new codes.
              </div>
            )}
          </div>
        </div>

        <Notice tone="info">
          Your name and email are managed with your owner account. Contact your administrator if they need to be changed.
        </Notice>

        <div className="adm-wrap">
          <button type="button" className="adm-btn adm-btn-secondary" onClick={openPasswordModal}>
            <KeyRound size={16} aria-hidden="true" /> Change password
          </button>
          {twoFactorOn && (
            <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setRegenConfirmOpen(true)}>
              <ShieldCheck size={16} aria-hidden="true" /> Regenerate recovery codes
            </button>
          )}
          <button type="button" className="adm-btn adm-btn-danger" onClick={() => setSignoutConfirmOpen(true)}>
            <LogOut size={16} aria-hidden="true" /> Sign out all devices
          </button>
        </div>
      </div>

      <Modal
        open={passwordOpen}
        onClose={closePasswordModal}
        title="Change password"
        subtitle="Choose a strong new password. Changing your password will sign out all devices."
        size="md"
        footer={
          <>
            <button type="button" className="adm-btn adm-btn-secondary" onClick={closePasswordModal} disabled={passwordBusy}>
              Cancel
            </button>
            <button type="submit" form="adm-change-password-form" className="adm-btn adm-btn-primary" disabled={passwordBusy}>
              {passwordBusy ? 'Updating…' : 'Update password'}
            </button>
          </>
        }
      >
        <form id="adm-change-password-form" className="adm-stack" onSubmit={submitPasswordChange}>
          {passwordError && <Notice tone="error">{passwordError}</Notice>}
          <Notice tone="warn" icon={AlertTriangle}>
            After your password is changed, every signed-in device will be signed out, including this one.
          </Notice>
          <Field label="Current password">
            <input
              className="adm-input"
              type="password"
              value={passwordForm.currentPassword}
              onChange={(e) => setPasswordForm((prev) => ({ ...prev, currentPassword: e.target.value }))}
              autoComplete="current-password"
              required
              data-autofocus
            />
          </Field>
          <Field label="New password" hint="Use a password you do not use anywhere else.">
            <input
              className="adm-input"
              type="password"
              value={passwordForm.newPassword}
              onChange={(e) => setPasswordForm((prev) => ({ ...prev, newPassword: e.target.value }))}
              autoComplete="new-password"
              required
            />
          </Field>
          <PasswordRules password={passwordForm.newPassword} />
          <Field label="Confirm new password">
            <input
              className="adm-input"
              type="password"
              value={passwordForm.confirmPassword}
              onChange={(e) => setPasswordForm((prev) => ({ ...prev, confirmPassword: e.target.value }))}
              autoComplete="new-password"
              required
            />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={regenConfirmOpen}
        onClose={() => {
          if (!regenBusy) setRegenConfirmOpen(false)
        }}
        onConfirm={confirmRegenerateCodes}
        title="Regenerate recovery codes?"
        message="This will make your old recovery codes stop working. You will get 10 new codes and must save them right away."
        confirmLabel="Generate new codes"
        cancelLabel="Cancel"
        tone="danger"
        busy={regenBusy}
      />

      <Modal
        open={Array.isArray(recoveryCodes)}
        onClose={() => {}}
        title="Save your new recovery codes"
        subtitle="These codes replace your old ones. Save them before leaving this screen."
        size="md"
      >
        <RecoveryCodes
          codes={recoveryCodes || []}
          onSaved={() => {
            setRecoveryCodes(null)
            reload()
          }}
        />
      </Modal>

      <ConfirmDialog
        open={signoutConfirmOpen}
        onClose={() => {
          if (!signoutBusy) setSignoutConfirmOpen(false)
        }}
        onConfirm={confirmSignOutAll}
        title="Sign out all devices?"
        message="This will sign you out everywhere, including this browser. You will need to sign in again."
        confirmLabel="Sign out everywhere"
        cancelLabel="Cancel"
        tone="danger"
        busy={signoutBusy}
      />

      <Modal
        open={Boolean(twoFactorModal)}
        onClose={() => {
          if (twoFactorStep === 'codes') finishTwoFactorSetup()
          else closeTwoFactorModal()
        }}
        title={twoFactorTitles[twoFactorStep] || 'Two-step verification'}
        subtitle={twoFactorSubtitles[twoFactorStep]}
        size={twoFactorStep === 'codes' ? 'lg' : 'md'}
        footer={
          twoFactorStep === 'password' ? (
            <>
              <button type="button" className="adm-btn adm-btn-secondary" onClick={closeTwoFactorModal} disabled={twoFactorBusy}>
                Cancel
              </button>
              <button type="submit" form="adm-twofactor-password-form" className="adm-btn adm-btn-primary" disabled={twoFactorBusy}>
                {twoFactorBusy ? 'Checking…' : 'Continue'}
              </button>
            </>
          ) : twoFactorStep === 'scan' ? (
            <>
              <button type="button" className="adm-btn adm-btn-secondary" onClick={closeTwoFactorModal} disabled={twoFactorBusy}>
                Cancel
              </button>
              <button type="submit" form="adm-twofactor-verify-form" className="adm-btn adm-btn-primary" disabled={twoFactorBusy}>
                {twoFactorBusy ? 'Verifying…' : 'Verify and turn on'}
              </button>
            </>
          ) : undefined
        }
      >
        {twoFactorStep === 'password' && (
          <form id="adm-twofactor-password-form" className="adm-stack" onSubmit={submitTwoFactorPassword} noValidate>
            <Notice tone="info" icon={ShieldCheck}>
              You will scan a QR code with an authenticator app such as Google Authenticator, 1Password, or Authy, then enter the 6-digit code it shows.
            </Notice>
            {twoFactorError && <Notice tone="error">{twoFactorError}</Notice>}
            <Field label="Current password">
              <input
                className="adm-input"
                type="password"
                value={twoFactorPassword}
                onChange={(e) => setTwoFactorPassword(e.target.value)}
                autoComplete="current-password"
                aria-label="Current password for two-step verification"
                data-autofocus
                required
              />
            </Field>
          </form>
        )}

        {twoFactorStep === 'scan' && twoFactorModal?.enrollment && (
          <div className="adm-stack">
            <Notice tone="info" icon={Smartphone}>
              <strong>Set up two-step verification.</strong> Scan this code with an authenticator app, then type the current 6-digit code for Schultz Storage.
            </Notice>
            {twoFactorError && <Notice tone="error">{twoFactorError}</Notice>}
            <div className="adm-qr">
              <img src={qrSource(twoFactorModal.enrollment.qrCode)} alt="QR code for authenticator app setup" width="210" height="210" />
            </div>
            <div>
              <p className="adm-label" style={{ marginBottom: 6 }}>
                Can’t scan it? Type this setup key
              </p>
              <div className="adm-secret">
                <span style={{ flex: 1 }}>{twoFactorModal.enrollment.secret}</span>
                <button
                  type="button"
                  className="adm-btn adm-btn-secondary adm-btn-sm adm-btn-icon"
                  aria-label="Copy setup key"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(twoFactorModal.enrollment.secret)
                      setTwoFactorCopied(true)
                      setTimeout(() => setTwoFactorCopied(false), 2000)
                    } catch {
                      // Clipboard access can be blocked by the browser; the key stays visible.
                    }
                  }}
                >
                  {twoFactorCopied ? <CheckCircle2 size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                </button>
              </div>
            </div>
            <form id="adm-twofactor-verify-form" className="adm-stack" onSubmit={submitTwoFactorCode} noValidate>
              <label className="adm-field">
                <span className="adm-label">Code from your app</span>
                <input
                  className="adm-input"
                  style={{ fontSize: 22, letterSpacing: '0.22em', fontVariantNumeric: 'tabular-nums' }}
                  value={twoFactorCode}
                  onChange={(e) => setTwoFactorCode(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                  aria-label="Code from your authenticator app"
                  autoFocus
                />
              </label>
            </form>
          </div>
        )}

        {twoFactorStep === 'codes' && <RecoveryCodes codes={twoFactorModal?.codes || []} onSaved={finishTwoFactorSetup} />}
      </Modal>

      <ConfirmDialog
        open={twoFactorConfirmOpen}
        onClose={() => {
          if (!twoFactorDisableBusy) setTwoFactorConfirmOpen(false)
        }}
        onConfirm={confirmDisableTwoFactor}
        title="Turn off two-step verification?"
        message="You will only need your username and password to sign in. Your authenticator app, pending setups, and 10 recovery codes will be removed from this account."
        confirmLabel="Turn off two-step verification"
        cancelLabel="Keep it on"
        tone="danger"
        busy={twoFactorDisableBusy}
      />
    </div>
  )
}
