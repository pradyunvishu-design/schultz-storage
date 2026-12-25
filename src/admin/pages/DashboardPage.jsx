import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BarChart3,
  Bell,
  CalendarCheck,
  CalendarPlus,
  Clock,
  DollarSign,
  Package,
  Plus,
  RefreshCw,
  Settings,
  UserPlus,
  Warehouse,
} from 'lucide-react'
import { get } from '../api'
import {
  EmptyState,
  ErrorPanel,
  Notice,
  PageHeader,
  PageLoader,
  StatusBadge,
  formatDate,
  formatMoney,
  formatRelative,
  useAsyncData,
} from '../ui'

const ACTION_LABELS = {
  'reservation.created': 'Reservation request received',
  'reservation.approved': 'Reservation approved',
  'reservation.waitlisted': 'Reservation waitlisted',
  'reservation.canceled': 'Reservation canceled',
  'reservation.completed': 'Reservation completed',
  'reservation.converted': 'Reservation converted to rental',
  'reservation.assigned': 'Unit assigned to reservation',
  'reservation.updated': 'Reservation updated',
  'unit.created': 'Unit added',
  'unit.updated': 'Unit updated',
  'unit.status_changed': 'Unit status changed',
  'unit.archived': 'Unit archived',
  'unit.restored': 'Unit restored',
  'units.imported': 'Units imported',
  'units.exported': 'Units exported',
  'customer.created': 'Customer added',
  'customer.updated': 'Customer updated',
  'customer.archived': 'Customer archived',
  'customer.restored': 'Customer restored',
  'rental.created': 'Rental started',
  'rental.ended': 'Rental ended',
  'payment.recorded': 'Payment recorded',
  'payment.verified': 'Payment verified',
  'payment.voided': 'Payment voided',
  'settings.updated': 'Settings updated',
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.password_changed': 'Password changed',
}

function friendlyAction(action) {
  if (!action) return 'Activity'
  if (ACTION_LABELS[action]) return ACTION_LABELS[action]
  // Fallback: "unit.status_changed" -> "Unit status changed"
  const parts = String(action).split(/[._]/).filter(Boolean)
  if (parts.length === 0) return 'Activity'
  const [first, ...rest] = parts
  const head = first.charAt(0).toUpperCase() + first.slice(1)
  const tail = rest.join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return tail ? `${head} ${tail}` : head
}

function reservationLabel(reservation) {
  return reservation.requestedTypeName || reservation.requestedSize || 'Storage request'
}

function StatCard({ icon: Icon, label, value, note, tone = 'gray' }) {
  return (
    <div className={`adm-stat adm-stat--${tone}`}>
      <div className="adm-stat-icon">
        <Icon size={20} aria-hidden="true" />
      </div>
      <div className="adm-stat-label">{label}</div>
      <div className="adm-stat-value">{value}</div>
      {note ? <div className="adm-stat-note">{note}</div> : null}
    </div>
  )
}

export default function DashboardPage() {
  const { data, loading, error, reload } = useAsyncData(() => get('/admin/overview'), [])

  if (loading) {
    return (
      <>
        <PageHeader
          title="Dashboard"
          description="A quick look at what needs your attention today."
        />
        <PageLoader label="Loading your dashboard…" />
      </>
    )
  }

  if (error) {
    return (
      <>
        <PageHeader
          title="Dashboard"
          description="A quick look at what needs your attention today."
        />
        <ErrorPanel error={error} onRetry={reload} title="We could not load the dashboard" />
      </>
    )
  }

  const stats = data?.stats || {}
  const lowAvailability = Array.isArray(data?.lowAvailability) ? data.lowAvailability : []
  const recentReservations = Array.isArray(data?.recentReservations) ? data.recentReservations.slice(0, 6) : []
  const upcomingMoveIns = Array.isArray(data?.upcomingMoveIns) ? data.upcomingMoveIns : []
  const recentActivity = Array.isArray(data?.recentActivity) ? data.recentActivity : []
  const hasUnits = Number(stats.totalUnits) > 0

  const occupancyValue = stats.occupancyPct == null ? '—' : `${stats.occupancyPct}%`
  const occupancyNote = hasUnits
    ? `${stats.occupied || 0} of ${stats.totalUnits} units occupied`
    : 'Add units to track occupancy'

  const monthPaymentCount = Number(stats.monthPaymentCount ?? 0)
  const revenueValue = monthPaymentCount === 0 ? '—' : formatMoney(stats.monthRevenueCents)
  const revenueNote =
    monthPaymentCount === 0
      ? 'No verified payments this month'
      : `${monthPaymentCount} verified payment${monthPaymentCount === 1 ? '' : 's'} this month`

  const availableNoteParts = []
  if (hasUnits) {
    availableNoteParts.push(`${stats.totalUnits} total`)
    if (stats.reserved > 0) availableNoteParts.push(`${stats.reserved} reserved`)
    if (stats.maintenance > 0) availableNoteParts.push(`${stats.maintenance} in maintenance`)
  }
  const availableNote = availableNoteParts.length > 0 ? availableNoteParts.join(' · ') : 'No units entered yet'

  const pendingNote =
    stats.waitlisted > 0
      ? `${stats.waitlisted} on the waitlist`
      : 'No one on the waitlist'

  const activeRentalsNote = stats.expectedMonthlyCents > 0
    ? `${formatMoney(stats.expectedMonthlyCents)}/mo expected`
    : 'Based on active rentals'

  return (
    <div className="adm-stack">
      <PageHeader
        title="Dashboard"
        description="A quick look at what needs your attention today."
        actions={
          <button type="button" className="adm-btn adm-btn-secondary" onClick={reload}>
            <RefreshCw size={16} aria-hidden="true" />
            Refresh
          </button>
        }
      />

      {!hasUnits ? (
        <Notice tone="warn" icon={Warehouse}>
          <div className="adm-stack-sm">
            <div>
              <strong style={{ display: 'block', marginBottom: 4 }}>You haven&apos;t added any storage units yet.</strong>
              <span className="adm-muted" style={{ color: 'inherit' }}>
                Once you add your real units, this dashboard will show what&apos;s available, what needs attention, and how things are going.
              </span>
            </div>
            <div className="adm-wrap">
              <Link className="adm-btn adm-btn-primary adm-btn-sm" to="/admin/units?new=1">
                <Plus size={16} aria-hidden="true" />
                Add your first unit
              </Link>
              <Link className="adm-btn adm-btn-secondary adm-btn-sm" to="/admin/units?import=1">
                Import a CSV
              </Link>
            </div>
          </div>
        </Notice>
      ) : null}

      <div className="adm-stats" aria-label="Key numbers">
        <StatCard
          icon={Package}
          label="Available units"
          value={String(stats.available ?? 0)}
          note={availableNote}
          tone="green"
        />
        <StatCard
          icon={Bell}
          label="Pending requests"
          value={String(stats.pendingReservations ?? 0)}
          note={pendingNote}
          tone="yellow"
        />
        <StatCard
          icon={BarChart3}
          label="Occupied units"
          value={occupancyValue}
          note={occupancyNote}
          tone="red"
        />
        <StatCard
          icon={DollarSign}
          label="Verified revenue this month"
          value={revenueValue}
          note={revenueNote}
          tone={monthPaymentCount === 0 ? 'gray' : 'green'}
        />
        <StatCard
          icon={CalendarCheck}
          label="Active rentals"
          value={String(stats.activeRentals ?? 0)}
          note={activeRentalsNote}
          tone="gray"
        />
      </div>

      <div className="adm-grid-main-side">
        <div className="adm-stack">
          <div className="adm-card adm-card-flush">
            <div className="adm-card-head">
              <div>
                <h2>Recent reservations</h2>
                <p>Newest requests and bookings, so you can follow up quickly.</p>
              </div>
              <Link className="adm-btn adm-btn-ghost adm-btn-sm" to="/admin/reservations">
                View all
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>

            {recentReservations.length === 0 ? (
              <div style={{ padding: '0 22px 22px' }}>
                <EmptyState
                  icon={CalendarCheck}
                  title="No reservations yet"
                  action={
                    <Link className="adm-btn adm-btn-primary adm-btn-sm" to="/admin/reservations?new=1">
                      <Plus size={16} aria-hidden="true" />
                      New reservation
                    </Link>
                  }
                >
                  When someone asks to hold a unit, it will show up here.
                </EmptyState>
              </div>
            ) : (
              <div className="adm-list" style={{ padding: '0 22px 10px' }}>
                {recentReservations.map((reservation) => (
                  <Link
                    key={reservation.id}
                    to={`/admin/reservations?open=${encodeURIComponent(reservation.id)}`}
                    className="adm-list-row"
                    style={{ textDecoration: 'none', color: 'inherit' }}
                    aria-label={`Open reservation for ${reservation.customer?.fullName || 'customer'}`}
                  >
                    <div className="adm-list-main">
                      <div className="adm-list-title">{reservation.customer?.fullName || 'Unknown customer'}</div>
                      <div className="adm-list-sub">
                        {reservationLabel(reservation)}
                        {reservation.reference ? ` · Ref ${reservation.reference}` : ''}
                        {' · '}
                        {formatRelative(reservation.createdAt)}
                      </div>
                    </div>
                    <div className="adm-row" style={{ gap: 10, flexShrink: 0 }}>
                      <StatusBadge status={reservation.status} kind="reservation" />
                      <ArrowRight size={16} aria-hidden="true" style={{ color: 'var(--adm-muted)' }} />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="adm-card">
            <div className="adm-card-head">
              <div>
                <h2>Recent activity</h2>
                <p>A simple record of recent changes in the office.</p>
              </div>
            </div>

            {recentActivity.length === 0 ? (
              <p className="adm-muted" style={{ margin: 0 }}>
                No recent activity yet. As you add units, take requests, and update records, you&apos;ll see it here.
              </p>
            ) : (
              <div className="adm-list">
                {recentActivity.map((item) => (
                  <div key={item.id} className="adm-list-row">
                    <div className="adm-list-main">
                      <div className="adm-list-title">{friendlyAction(item.action)}</div>
                      <div className="adm-list-sub">
                        {item.actorLabel || 'System'}
                        {' · '}
                        {formatRelative(item.createdAt)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="adm-stack">
          <div className="adm-card">
            <div className="adm-card-head">
              <div>
                <h2>Quick actions</h2>
                <p>Common things you may want to do.</p>
              </div>
            </div>
            <div className="adm-quick-grid">
              <Link to="/admin/units?new=1" className="adm-quick-btn">
                <Plus size={20} aria-hidden="true" />
                <span>Add unit</span>
              </Link>
              <Link to="/admin/reservations?new=1" className="adm-quick-btn">
                <CalendarPlus size={20} aria-hidden="true" />
                <span>New reservation</span>
              </Link>
              <Link to="/admin/customers?new=1" className="adm-quick-btn">
                <UserPlus size={20} aria-hidden="true" />
                <span>Add customer</span>
              </Link>
              <Link to="/admin/settings" className="adm-quick-btn">
                <Settings size={20} aria-hidden="true" />
                <span>Settings</span>
              </Link>
            </div>
          </div>

          <div className="adm-card">
            <div className="adm-card-head">
              <div>
                <h2>Low availability</h2>
                <p>Unit types that are almost full.</p>
              </div>
            </div>

            {!hasUnits ? (
              <p className="adm-muted" style={{ margin: 0 }}>
                Availability alerts will appear here after you add units.
              </p>
            ) : lowAvailability.length === 0 ? (
              <Notice tone="success">
                <strong style={{ display: 'block', marginBottom: 2 }}>Looking good.</strong>
                No unit types are running low right now.
              </Notice>
            ) : (
              <div className="adm-list">
                {lowAvailability.map((item) => (
                  <div key={item.unitTypeId} className="adm-list-row">
                    <div className="adm-list-main">
                      <div className="adm-list-title">{item.label}</div>
                      <div className="adm-list-sub">
                        Only {item.available} left of {item.total}
                      </div>
                    </div>
                    <div className="adm-row" style={{ gap: 10, flexShrink: 0 }}>
                      <span className="adm-badge adm-badge--yellow">Low</span>
                      <Link className="adm-link" to="/admin/units" style={{ fontSize: 13 }}>
                        View units
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="adm-card">
            <div className="adm-card-head">
              <div>
                <h2>Upcoming move-ins</h2>
                <p>Confirmed reservations with a move-in date coming up.</p>
              </div>
            </div>

            {upcomingMoveIns.length === 0 ? (
              <p className="adm-muted" style={{ margin: 0 }}>
                No upcoming move-ins scheduled.
              </p>
            ) : (
              <div className="adm-list">
                {upcomingMoveIns.map((reservation) => (
                  <Link
                    key={reservation.id}
                    to={`/admin/reservations?open=${encodeURIComponent(reservation.id)}`}
                    className="adm-list-row"
                    style={{ textDecoration: 'none', color: 'inherit' }}
                    aria-label={`Open move-in for ${reservation.customer?.fullName || 'customer'}`}
                  >
                    <div className="adm-list-main">
                      <div className="adm-list-title">{reservation.customer?.fullName || 'Unknown customer'}</div>
                      <div className="adm-list-sub">
                        <span className="adm-row" style={{ gap: 6, display: 'inline-flex' }}>
                          <Clock size={13} aria-hidden="true" />
                          {formatDate(reservation.preferredMoveInDate, { weekday: 'short', month: 'short', day: 'numeric' })}
                        </span>
                        {reservation.assignedUnit?.unitNumber ? ` · Unit ${reservation.assignedUnit.unitNumber}` : ''}
                        {!reservation.assignedUnit?.unitNumber && reservationLabel(reservation) ? ` · ${reservationLabel(reservation)}` : ''}
                      </div>
                    </div>
                    <ArrowRight size={16} aria-hidden="true" style={{ color: 'var(--adm-muted)', flexShrink: 0 }} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
