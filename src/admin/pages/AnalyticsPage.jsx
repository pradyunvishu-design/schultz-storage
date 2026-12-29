import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BarChart3,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Eye,
  Globe,
  LayoutList,
  Package,
  Percent,
  RefreshCw,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react'
import {
  ResponsiveContainer,
  AreaChart,
  BarChart,
  ComposedChart,
  Area,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts'
import { get } from '../api'
import {
  PageHeader,
  PageLoader,
  ErrorPanel,
  EmptyState,
  Notice,
  useAsyncData,
  formatMoney,
  formatDate,
} from '../ui'

const RANGES = [7, 30, 90]

const AXIS_COMMON = {
  stroke: '#efebe4',
  axisLine: false,
  tickLine: false,
  tick: { fontSize: 12 },
}

const GRID_PROPS = { stroke: '#efebe4' }

const tooltipStyle = {
  background: '#fff',
  border: '1px solid #e2ddd4',
  borderRadius: 14,
  boxShadow: '0 8px 24px rgba(22, 25, 27, 0.08)',
  fontSize: 13,
  color: '#1c2023',
}

function ChartTooltip({ active, payload, label, valueFormatter }) {
  if (!active || !payload || payload.length === 0) return null
  return (
    <div style={tooltipStyle}>
      {label != null ? <div style={{ fontWeight: 650, marginBottom: 4 }}>{label}</div> : null}
      {payload.map((entry) => (
        <div key={entry.dataKey ?? entry.name} className="adm-row-between" style={{ gap: 14, marginTop: 3 }}>
          <span>{entry.name || entry.dataKey}</span>
          <strong>{valueFormatter ? valueFormatter(entry.value) : entry.value}</strong>
        </div>
      ))}
    </div>
  )
}

function ChartSurface({ children }) {
  return <div className="adm-chart">{children}</div>
}

function SectionCard({ title, subtitle, children }) {
  return (
    <section className="adm-card">
      <div className="adm-card-head">
        <div>
          <h2>{title}</h2>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
      </div>
      {children}
    </section>
  )
}

function StatCard({ label, value, icon: Icon, tone, note }) {
  return (
    <div className={`adm-stat adm-stat--${tone}`}>
      <span className="adm-stat-icon">
        <Icon size={20} aria-hidden="true" />
      </span>
      <div className="adm-stat-label">{label}</div>
      <div className="adm-stat-value">{value}</div>
      {note ? <div className="adm-stat-note">{note}</div> : null}
    </div>
  )
}

function formatPercent(value) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return `${value}%`
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------
function VerifiedRevenueChart({ revenueTrend }) {
  const data = (revenueTrend || []).map((point) => ({ label: point.label, verifiedCents: point.verifiedCents }))
  return (
    <ChartSurface>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis dataKey="label" interval="preserveStartEnd" minTickGap={24} {...AXIS_COMMON} />
          <YAxis {...AXIS_COMMON} tickFormatter={(value) => formatMoney(value)} width={96} />
          <Tooltip content={<ChartTooltip valueFormatter={(value) => formatMoney(value)} />} />
          <Area dataKey="verifiedCents" type="monotone" stroke="#1d5f8f" fill="#1d5f8f" fillOpacity={0.15} />
          <Legend />
        </AreaChart>
      </ResponsiveContainer>
    </ChartSurface>
  )
}

function ReservationTrendChart({ reservationTrend }) {
  const data = (reservationTrend || []).map((point) => ({
    label: point.label,
    requests: point.requests,
    confirmed: point.confirmed,
    waitlisted: point.waitlisted,
  }))
  return (
    <ChartSurface>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis dataKey="label" interval="preserveStartEnd" minTickGap={24} {...AXIS_COMMON} />
          <YAxis {...AXIS_COMMON} allowDecimals={false} />
          <Tooltip content={<ChartTooltip />} />
          <Bar dataKey="requests" fill="#cb2229" radius={[6, 6, 0, 0]} />
          <Bar dataKey="confirmed" fill="#1d6b45" radius={[6, 6, 0, 0]} />
          <Bar dataKey="waitlisted" fill="#b47a06" radius={[6, 6, 0, 0]} />
          <Legend />
        </BarChart>
      </ResponsiveContainer>
    </ChartSurface>
  )
}

function WebsiteTrafficChart({ daily }) {
  const data = (daily || []).map((point) => ({ label: point.label, visitors: point.visitors, pageViews: point.pageViews }))
  return (
    <ChartSurface>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis dataKey="label" interval="preserveStartEnd" minTickGap={24} {...AXIS_COMMON} />
          <YAxis {...AXIS_COMMON} />
          <Tooltip content={<ChartTooltip />} />
          <Area dataKey="visitors" type="monotone" stroke="#1d5f8f" fill="#1d5f8f" fillOpacity={0.12} />
          <Area dataKey="pageViews" type="monotone" stroke="#1c2023" fill="#1c2023" fillOpacity={0.1} />
          <Legend />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartSurface>
  )
}

function WebsiteRequestsChart({ daily }) {
  const data = (daily || []).map((point) => ({ label: point.label, requests: point.requests, confirmed: point.confirmed }))
  return (
    <ChartSurface>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis dataKey="label" interval="preserveStartEnd" minTickGap={24} {...AXIS_COMMON} />
          <YAxis {...AXIS_COMMON} allowDecimals={false} />
          <Tooltip content={<ChartTooltip />} />
          <Bar dataKey="requests" fill="#cb2229" radius={[6, 6, 0, 0]} />
          <Bar dataKey="confirmed" fill="#1d6b45" radius={[6, 6, 0, 0]} />
          <Legend />
        </BarChart>
      </ResponsiveContainer>
    </ChartSurface>
  )
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------
function MostRequestedList({ items }) {
  if (!items || items.length === 0) {
    return <p className="adm-muted">No requested sizes recorded.</p>
  }
  return (
    <div className="adm-list">
      {items.map((item) => (
        <div className="adm-list-row" key={item.id}>
          <div className="adm-list-main">
            <div className="adm-list-title">{item.label}</div>
            <div className="adm-list-sub">
              {item.count} request(s) · {item.confirmed} confirmed
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

function MostViewedList({ items }) {
  if (!items || items.length === 0) {
    return <p className="adm-muted">No listing views recorded.</p>
  }
  return (
    <div className="adm-list">
      {items.map((item) => (
        <div className="adm-list-row" key={item.id}>
          <div className="adm-list-main">
            <div className="adm-list-title">{item.label}</div>
            <div className="adm-list-sub">{item.views} view(s)</div>
          </div>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Business Performance sections
// ---------------------------------------------------------------------------
function AvailabilityStats({ availability }) {
  const stats = [
    { label: 'Available', value: availability.available ?? 0, icon: CheckCircle2, tone: 'green' },
    {
      label: 'Occupied',
      value: availability.occupied ?? 0,
      icon: XCircle,
      tone: 'red',
      note: availability.occupancyPct != null ? `Occupancy: ${availability.occupancyPct}%` : null,
    },
    { label: 'Reserved', value: availability.reserved ?? 0, icon: Clock, tone: 'yellow' },
    { label: 'Maintenance', value: availability.maintenance ?? 0, icon: Wrench, tone: 'gray' },
    { label: 'Total units', value: availability.total ?? 0, icon: Package, tone: 'gray' },
  ]
  return (
    <div className="adm-stats">
      {stats.map((stat) => (
        <StatCard key={stat.label} label={stat.label} value={stat.value} icon={stat.icon} tone={stat.tone} note={stat.note} />
      ))}
    </div>
  )
}

function RevenueSection({ revenue, days }) {
  const verifiedCount = revenue.verifiedPaymentCountInPeriod ?? 0
  const hasAnyVerified = revenue.hasAnyVerifiedPayments === true
  const canShowChart = hasAnyVerified && verifiedCount > 0
  return (
    <SectionCard
      title="Revenue"
      subtitle={revenue.note || 'Verified revenue is money actually received. Expected monthly rent is the sum of active rental agreements, not money received.'}
    >
      <div className="adm-revenue-split">
        <div className="adm-revenue-box">
          <div className="adm-label">Verified revenue · last {days} days</div>
          <strong>{formatMoney(revenue.verifiedInPeriodCents)}</strong>
          <p className="adm-muted">{verifiedCount} verified payment(s)</p>
        </div>
        <div className="adm-revenue-box">
          <div className="adm-label">Expected monthly rent</div>
          <strong>{formatMoney(revenue.expectedMonthlyCents)}</strong>
          <p className="adm-muted">
            From {revenue.activeRentalCount ?? 0} active rental agreement(s) — not money received.
          </p>
        </div>
      </div>
      {canShowChart ? (
        <VerifiedRevenueChart revenueTrend={revenue.revenueTrend || []} />
      ) : (
        <Notice tone="warn">
          {hasAnyVerified ? 'No verified payments in this period.' : 'No verified payments have been recorded yet, so actual revenue is not available.'}
        </Notice>
      )}
    </SectionCard>
  )
}

function ReservationDemand({ business }) {
  const trend = business.reservationTrend || []
  const mostRequested = business.mostRequested || []
  return (
    <div className="adm-grid-main-side">
      <SectionCard
        title="Reservation demand"
        subtitle={`${business.requestsInPeriod ?? 0} request(s) in this period`}
      >
        <ReservationTrendChart reservationTrend={trend} />
      </SectionCard>
      <SectionCard title="Most requested sizes" subtitle="The sizes customers asked for most.">
        <MostRequestedList items={mostRequested} />
      </SectionCard>
    </div>
  )
}

function CategoryList({ byCategory }) {
  if (!byCategory || byCategory.length === 0) return null
  return (
    <SectionCard title="Inventory by category" subtitle="Units grouped by category.">
      <div className="adm-stack-sm">
        {byCategory.map((category) => {
          const total = category.total || 0
          const segments = [
            { key: 'available', value: category.available || 0, className: 'adm-bar-available' },
            { key: 'reserved', value: category.reserved || 0, className: 'adm-bar-reserved' },
            { key: 'occupied', value: category.occupied || 0, className: 'adm-bar-occupied' },
            { key: 'maintenance', value: category.maintenance || 0, className: 'adm-bar-maintenance' },
          ]
          return (
            <div key={category.id}>
              <div className="adm-row-between">
                <strong>{category.label}</strong>
                <span className="adm-muted">{total} total</span>
              </div>
              <div className="adm-bar" role="img" aria-label={`${category.label}: ${total} units`}>
                {segments
                  .filter((segment) => segment.value > 0)
                  .map((segment) => (
                    <span
                      key={segment.key}
                      className={segment.className}
                      style={{ width: total > 0 ? `${(segment.value / total) * 100}%` : 0, flexShrink: 0 }}
                    />
                  ))}
              </div>
              <div className="adm-legend">
                <span>
                  <i style={{ background: '#2f9a65' }} />Available <b>{category.available || 0}</b>
                </span>
                <span>
                  <i style={{ background: '#e3ad33' }} />Reserved <b>{category.reserved || 0}</b>
                </span>
                <span>
                  <i style={{ background: '#cb2229' }} />Occupied <b>{category.occupied || 0}</b>
                </span>
                <span>
                  <i style={{ background: '#a8a49f' }} />Maintenance <b>{category.maintenance || 0}</b>
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </SectionCard>
  )
}

function BusinessPerformance({ business, days }) {
  const availability = business?.availability || {}
  const total = availability.total ?? 0
  const unitsNote = business?.notes?.units
  if (total === 0 || unitsNote) {
    return (
      <div className="adm-stack">
        <Notice tone="info" icon={Package}>
          {unitsNote || 'No storage units have been entered yet. Add real inventory in Storage Units to see occupancy.'}{' '}
          <Link to="/admin/units" className="adm-link">
            Add storage units
          </Link>
        </Notice>
      </div>
    )
  }
  const requestsInPeriod = business.requestsInPeriod ?? 0
  return (
    <div className="adm-stack">
      <AvailabilityStats availability={availability} />
      <RevenueSection revenue={business.revenue || {}} days={days} />
      {requestsInPeriod > 0 ? (
        <ReservationDemand business={business} />
      ) : (
        <EmptyState
          icon={CalendarCheck}
          title="No reservation requests in this period"
          children="Reservation requests created in this period will appear here."
        />
      )}
      <CategoryList byCategory={business.byCategory} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Website Performance
// ---------------------------------------------------------------------------
function WebsitePerformance({ website }) {
  if (!website || !website.hasData) {
    return (
      <div className="adm-stack">
        <Notice tone="info" icon={Globe}>
          No website analytics recorded yet. First-party, cookieless analytics starts collecting once the public site is connected
          and receives visitors.
        </Notice>
        {website?.note ? <p className="adm-muted">{website.note}</p> : null}
      </div>
    )
  }
  const daily = website.daily || []
  const stats = [
    { label: 'Unique visitors', value: website.uniqueVisitors ?? 0, icon: Users, tone: 'gray' },
    { label: 'Page views', value: website.pageViews ?? 0, icon: Eye, tone: 'gray' },
    { label: 'Listing views', value: website.listingViews ?? 0, icon: LayoutList, tone: 'gray' },
    { label: 'Website requests', value: website.requests ?? 0, icon: CalendarCheck, tone: 'gray' },
    { label: 'Confirmed reservations', value: website.confirmedReservations ?? 0, icon: CheckCircle2, tone: 'green' },
    { label: 'Request rate', value: formatPercent(website.requestRatePct), icon: Percent, tone: 'gray' },
    { label: 'Confirmation rate', value: formatPercent(website.confirmationRatePct), icon: Percent, tone: 'gray' },
  ]
  return (
    <div className="adm-stack">
      <div className="adm-stats">
        {stats.map((stat) => (
          <StatCard key={stat.label} label={stat.label} value={stat.value} icon={stat.icon} tone={stat.tone} />
        ))}
      </div>
      <SectionCard title="Daily traffic" subtitle="Visitors and page views per day.">
        <WebsiteTrafficChart daily={daily} />
      </SectionCard>
      <SectionCard title="Daily website requests" subtitle="Requests and confirmed reservations per day.">
        <WebsiteRequestsChart daily={daily} />
      </SectionCard>
      <SectionCard title="Most viewed sizes" subtitle="Listing views by listing.">
        <MostViewedList items={website.popularListings} />
      </SectionCard>
      {website.note ? <p className="adm-muted">{website.note}</p> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function AnalyticsPage() {
  const [days, setDays] = useState(30)
  const [tab, setTab] = useState('business')
  const { data, loading, error, reload } = useAsyncData(() => get(`/admin/analytics?days=${days}`), [days])

  if (loading) return <PageLoader label="Loading analytics…" />
  if (error) return <ErrorPanel error={error} onRetry={reload} />

  const rangeOptions = RANGES.map((value) => ({ value, label: `${value} days` }))

  return (
    <div className="adm-stack">
      <PageHeader
        title="Analytics"
        description="Real numbers from your dashboard and website — nothing estimated."
        actions={
          <>
            <div className="adm-tabs" role="group" aria-label="Date range">
              {rangeOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="adm-tab"
                  aria-pressed={days === option.value}
                  onClick={() => setDays(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <button type="button" className="adm-btn adm-btn-secondary" onClick={reload}>
              <RefreshCw size={16} aria-hidden="true" /> Refresh
            </button>
          </>
        }
      />
      {data ? (
        <p className="adm-muted">
          Showing {formatDate(data.from)} – {formatDate(data.to)}
        </p>
      ) : null}
      <div className="adm-tabs" role="group" aria-label="Analytics section">
        <button type="button" className="adm-tab" aria-pressed={tab === 'business'} onClick={() => setTab('business')}>
          <BarChart3 size={16} aria-hidden="true" /> Business Performance
        </button>
        <button type="button" className="adm-tab" aria-pressed={tab === 'website'} onClick={() => setTab('website')}>
          <Globe size={16} aria-hidden="true" /> Website Performance
        </button>
      </div>
      {data && tab === 'business' ? <BusinessPerformance business={data.business} days={days} /> : null}
      {data && tab === 'website' ? <WebsitePerformance website={data.website} /> : null}
    </div>
  )
}
