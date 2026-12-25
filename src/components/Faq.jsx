import { useState } from 'react'
import { Plus } from 'lucide-react'
import { faqs } from '../data/site'
import { useCatalog } from '../lib/catalog'

export default function Faq() {
  const { business } = useCatalog()
  const [open, setOpen] = useState(0)

  return (
    <section id="faq" className="wrap pb-16 lg:pb-24">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,0.6fr)_minmax(0,1fr)] lg:gap-16">
        <div>
          <h2 className="text-[clamp(2rem,3.9vw,3.4rem)] leading-[1.06]">Common questions</h2>
          <p className="mt-4 max-w-[36ch] text-lg leading-relaxed text-muted">
            Don’t see yours? Call{' '}
            <a href={business.phoneHref} className="font-medium whitespace-nowrap text-ink underline decoration-sign decoration-2 underline-offset-4">
              {business.phone}
            </a>
            .
          </p>
        </div>
        <div className="border-t border-line">
          {faqs.map(([q, a], i) => (
            <div key={q} className="border-b border-line">
              <h3 className="tracking-normal">
                <button
                  type="button"
                  aria-expanded={open === i}
                  aria-controls={`faq-${i}`}
                  onClick={() => setOpen(open === i ? -1 : i)}
                  className="flex w-full items-center justify-between gap-4 py-5 pr-14 text-left text-lg font-semibold hover:text-sign md:gap-6 md:pr-0 md:text-xl"
                >
                  {q}
                  <Plus size={22} aria-hidden="true" className={`shrink-0 text-sign transition-transform duration-200 ${open === i ? 'rotate-45' : ''}`} />
                </button>
              </h3>
              <div id={`faq-${i}`} className="faq-body" data-open={open === i}>
                <div className="overflow-hidden">
                  <p className="max-w-[64ch] pb-6 leading-relaxed text-muted">{a}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
