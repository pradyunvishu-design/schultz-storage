import { ArrowUpRight, MapPin } from 'lucide-react'
import { useCatalog } from '../lib/catalog'

const areas = ['Richmond', 'Fulshear', 'Katy', 'Rosenberg']

export default function Location() {
  const { business } = useCatalog()
  return (
    <section id="location" className="wrap pb-16 lg:pb-24">
      <div className="grid overflow-hidden rounded-3xl bg-paper lg:grid-cols-2">
        <div className="p-6 sm:p-9 lg:p-12">
          <h2 className="text-[clamp(2rem,3.9vw,3.4rem)] leading-[1.06]">Right on FM 359 in Richmond</h2>
          <address className="mt-6 text-lg leading-relaxed not-italic">
            {business.street}
            <br />
            {business.cityLine}
          </address>
          <a href={business.directions} target="_blank" rel="noreferrer" className="btn btn-red mt-6">
            Get directions
            <ArrowUpRight size={18} aria-hidden="true" />
          </a>
          <h3 className="mt-10 text-lg">Serving Fort Bend County</h3>
          <ul className="mt-3 grid grid-cols-2 gap-2">
            {areas.map((town) => (
              <li key={town} className="flex items-center gap-2.5 rounded-2xl bg-white p-4 font-medium">
                <MapPin size={18} className="text-sign" aria-hidden="true" />
                {town}
              </li>
            ))}
          </ul>
        </div>
        <iframe
          title="Map showing Schultz Storage at 6630 FM 359, Richmond, Texas"
          src={business.mapEmbed}
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          className="h-[340px] w-full bg-tile lg:h-full"
        />
      </div>
    </section>
  )
}
