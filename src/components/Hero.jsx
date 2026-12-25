import { Cctv, Droplets, KeyRound, Users } from 'lucide-react'
import NeedSearch from './NeedSearch'
import RollDoor from './RollDoor'

const headline = ['Commercial Warehouse,', 'Enclosed Boat & RV,', 'and Self Storage', 'on FM 359']

const trust = [
  [KeyRound, '24/7 Gate Access'],
  [Cctv, 'Digital Surveillance'],
  [Droplets, 'On-Site Wash Bay'],
  [Users, 'Family-Owned & Operated'],
]

export default function Hero({ onCommercial, onNeed, onReserve }) {
  return (
    <section className="wrap">
      <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] lg:gap-14">
        <div className="flex min-w-0 flex-col justify-center pt-8 lg:py-8">
          <h1 className="text-[min(7.7vw,3.2rem)] leading-[1.06] lg:text-[min(4.1vw,3.75rem)]">
            {headline.map((line) => (
              <span key={line} className="block whitespace-nowrap">
                {line}{' '}
              </span>
            ))}
          </h1>
          <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-pretty text-muted">
            Powered 14' × 40' units with concrete floors and 24/7 gated access. Family-owned in Richmond, close to Fulshear and
            Katy.
          </p>
          <div className="mt-8">
            <p className="mb-3 font-display text-lg font-semibold tracking-tight">What are you storing?</p>
            <NeedSearch onNeed={onNeed} onReserve={onReserve} />
          </div>
          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
            <a href="#units" className="btn btn-red">
              Explore Units & Availability
            </a>
            <button type="button" onClick={onCommercial} className="btn btn-soft">
              Commercial Warehouse Inquiries
            </button>
          </div>
        </div>
        <div className="h-[116vw] max-h-[620px] min-w-0 lg:h-[max(560px,min(720px,calc(100svh-172px)))] lg:max-h-none">
          <RollDoor />
        </div>
      </div>
      <ul id="trust" className="grid grid-cols-2 gap-x-4 gap-y-3 py-7 lg:flex lg:gap-x-10">
        {trust.map(([Icon, label]) => (
          <li key={label} className="flex items-center gap-2.5 text-sm font-medium sm:text-[15px]">
            <Icon size={19} className="shrink-0 text-sign" aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
    </section>
  )
}
