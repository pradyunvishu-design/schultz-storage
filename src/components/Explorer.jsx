import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { LayoutGrid, Rows3 } from 'lucide-react'
import { statuses } from '../data/site'
import { useCatalog } from '../lib/catalog'
import UnitFinder from './UnitFinder'
import UnitPlan from './UnitPlan'

const dot = {
  available: 'bg-door',
  limited: 'bg-sign',
  waitlist: 'bg-ink',
  call: 'border-2 border-ink',
}

/* Cards glide to their new places where the browser supports View Transitions. */
function transition(change) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!document.startViewTransition || calm) change()
  else document.startViewTransition(() => flushSync(change))
}

const Status = ({ unit }) => (
  <span className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-[13px] font-medium whitespace-nowrap">
    <span className={`size-2 rounded-full ${dot[unit.status] ?? dot.call}`} aria-hidden="true" />
    {statuses[unit.status]?.label ?? statuses.call.label}
  </span>
)

const Action = ({ unit, onReserve, quiet = 'btn-soft', className = '' }) => (
  <button
    type="button"
    onClick={() => onReserve(unit.id)}
    className={`btn ${unit.status === 'available' || unit.status === 'limited' ? 'btn-red' : quiet} ${className}`}
  >
    {statuses[unit.status]?.action ?? statuses.call.action}
    <span className="sr-only">
      : {unit.name}, {unit.dims}
    </span>
  </button>
)

function Card({ unit, count, onReserve }) {
  const wide = count === 1
  const showPhoto = unit.photo && count <= 2

  return (
    <li style={{ viewTransitionName: `unit-${unit.id}` }} className={`group flex flex-col ${wide ? 'lg:grid lg:grid-cols-2 lg:gap-10' : ''}`}>
      <div className={`relative overflow-hidden rounded-3xl bg-paper ${showPhoto ? 'aspect-[16/10]' : ''}`}>
        {showPhoto ? (
          <img src={unit.photo.src} alt={unit.photo.alt} className="absolute inset-0 size-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <div className="px-5 pt-[72px] pb-6 transition-colors duration-300 group-hover:bg-tile">
            <UnitPlan unit={unit} />
          </div>
        )}
        <div className="absolute top-4 left-4">
          <Status unit={unit} />
        </div>
      </div>
      <div className={`flex flex-1 flex-col px-1 pt-5 ${wide ? 'lg:justify-center lg:pt-0' : ''}`}>
        <h3 className="text-2xl whitespace-nowrap">{unit.dims}</h3>
        <p className="mt-0.5 text-[15px] text-muted">{unit.name}</p>
        <p className="mt-2 text-[15px] font-medium" data-testid="unit-price">
          {unit.priceLabel || 'Call for pricing'}
        </p>
        {showPhoto && <UnitPlan unit={unit} className="mt-5" />}
        <dl className="mt-4 grid gap-1.5 text-[15px]">
          {[['Floor area', unit.area], ...unit.specs].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="text-muted">{k}</dt>
              <dd className="text-right">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 mb-5 text-[15px] leading-relaxed text-pretty">{unit.fit ? `${unit.fit}.` : ''}</p>
        <Action unit={unit} onReserve={onReserve} className={wide ? 'self-start' : 'mt-auto w-full'} />
      </div>
    </li>
  )
}

function Row({ unit, onReserve }) {
  return (
    <li
      style={{ viewTransitionName: `unit-${unit.id}` }}
      className="grid items-center gap-x-8 gap-y-4 rounded-3xl bg-paper p-5 transition-colors hover:bg-tile md:grid-cols-[190px_1fr_auto] lg:grid-cols-[210px_1fr_180px_180px] lg:px-7"
    >
      <div>
        <h3 className="text-xl whitespace-nowrap">{unit.dims}</h3>
        <p className="text-[15px] text-muted">{unit.name}</p>
        <p className="mt-1 text-sm font-medium">{unit.priceLabel || 'Call for pricing'}</p>
      </div>
      <UnitPlan unit={unit} />
      <div className="md:hidden lg:block">
        <Status unit={unit} />
      </div>
      <Action unit={unit} onReserve={onReserve} quiet="btn-white" />
    </li>
  )
}

export default function Explorer({ need, onNeed, onReserve }) {
  const { units, categories, notice } = useCatalog()
  const [active, setActive] = useState('all')
  const [view, setView] = useState('cards')

  useEffect(() => {
    if (active !== 'all' && !categories.some((c) => c.id === active)) setActive('all')
  }, [active, categories])

  const shown = active === 'all' ? units : units.filter((u) => u.category === active)
  const columns = shown.length > 2 ? 'sm:grid-cols-2 xl:grid-cols-4' : shown.length === 2 ? 'md:grid-cols-2' : ''

  return (
    <section id="units" className="wrap py-16 lg:py-24">
      <h2 className="text-[clamp(2rem,3.9vw,3.4rem)] leading-[1.06]">Units, sizes and availability</h2>
      <p className="mt-4 mb-9 max-w-[60ch] text-lg leading-relaxed text-pretty text-muted">
        Set a length for a recommended size, or browse everything below.
      </p>
      {notice && (
        <p role="status" className="mb-8 rounded-2xl bg-tile px-4 py-3 text-[15px] font-medium">
          {notice}
        </p>
      )}
      <UnitFinder need={need} onNeed={onNeed} onReserve={onReserve} />

      <div id="unit-tabs" style={{ viewTransitionName: 'unit-tabs' }} className="sticky top-[76px] z-20 -mx-5 mt-10 flex items-center gap-4 bg-white/95 px-5 py-3 backdrop-blur-sm sm:-mx-8 sm:px-8">
        <div className="-ml-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto p-1 [scrollbar-width:none]" role="group" aria-label="Filter units by type">
          {categories.map((c) => (
            <button key={c.id} type="button" aria-pressed={active === c.id} onClick={() => transition(() => setActive(c.id))} className="pill pill-soft">
              {c.label}
            </button>
          ))}
        </div>
        <p className="hidden text-sm whitespace-nowrap text-muted lg:block" aria-live="polite">
          {shown.length} unit {shown.length === 1 ? 'type' : 'types'}
        </p>
        <div className="flex shrink-0 rounded-full bg-tile p-1" role="group" aria-label="View">
          {[
            ['cards', LayoutGrid, 'Cards'],
            ['compare', Rows3, 'Compare sizes'],
          ].map(([id, Icon, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              aria-label={label}
              title={label}
              onClick={() => transition(() => setView(id))}
              className="grid h-9 w-11 place-items-center rounded-full text-muted transition-colors hover:text-ink aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-sm"
            >
              <Icon size={17} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="mt-8 rounded-3xl bg-paper px-5 py-8 text-[15px] text-muted" role="status">
          No unit types are listed right now. Call 281-415-6398 or send a request and we’ll help you find the right space.
        </p>
      ) : (
        <ul className={`mt-4 grid ${view === 'cards' ? `gap-x-5 gap-y-12 ${columns}` : 'gap-2.5'}`} data-testid="unit-list">
          {shown.map((u) => (view === 'cards' ? <Card key={u.id} unit={u} count={shown.length} onReserve={onReserve} /> : <Row key={u.id} unit={u} onReserve={onReserve} />))}
        </ul>
      )}
      <p className="mt-8 text-sm text-muted">
        Every plan uses the same scale: one tick is 10 feet and the green bar is the door. Availability changes often, so we confirm
        each request by phone or email.
      </p>
    </section>
  )
}
