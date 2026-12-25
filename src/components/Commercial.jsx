import { useCatalog } from '../lib/catalog'
import SpacePlanner from './SpacePlanner'

const specs = [
  ['Door', "12' wide × 14' tall"],
  ['Floor', 'Concrete'],
  ['Power', 'Lights and electricity, more available'],
  ['Depths', "30', 35', 40', 45', 50' or 80'"],
  ['Access', '24 hours a day, 7 days a week'],
]

export default function Commercial({ onInquire }) {
  const { business } = useCatalog()
  return (
    <section id="commercial" className="px-2 sm:px-3">
      <div className="on-dark rounded-[28px] bg-slate py-12 text-white sm:rounded-[36px] lg:py-20">
        <div className="wrap">
          <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
            <div className="flex flex-col justify-center">
              <h2 className="text-[clamp(2rem,3.9vw,3.4rem)] leading-[1.06]">A working warehouse bay, without the long commercial lease</h2>
              <p className="mt-6 max-w-[54ch] text-lg leading-relaxed text-pretty text-white/80">
                For contractors, landscapers, trades and online sellers who have outgrown the garage. Park the truck inside, rack
                the inventory, plug in the tools and lock one door behind you.
              </p>
              <dl className="mt-8 grid gap-3">
                {specs.map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[84px_1fr] gap-4">
                    <dt className="text-white/70">{k}</dt>
                    <dd className="font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-9 flex flex-col gap-2.5 sm:flex-row">
                <button type="button" onClick={() => onInquire()} className="btn btn-red">
                  Request a Commercial Tour
                </button>
                <a href={business.phoneHref} className="btn btn-light">
                  Call {business.phone}
                </a>
              </div>
            </div>
            <img
              src="/images/unit-row-1600.webp"
              srcSet="/images/unit-row-800.webp 800w, /images/unit-row-1600.webp 1600w"
              sizes="(min-width: 1024px) 60vw, 130vw"
              alt="A long row of enclosed units with tall green roll-up doors and a wide concrete drive"
              loading="lazy"
              className="aspect-[4/3] w-full rounded-3xl object-cover lg:aspect-auto lg:h-full lg:max-h-[600px]"
            />
          </div>
          <div className="mt-12 lg:mt-16">
            <SpacePlanner onInquire={onInquire} />
          </div>
        </div>
      </div>
    </section>
  )
}
