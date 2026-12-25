import { useCatalog } from '../lib/catalog'
import LeadForm from './LeadForm'

/* Red band with an oversized phone number, borrowed from the road sign. */
export default function Contact() {
  const { business } = useCatalog()
  return (
    <section id="contact" className="px-2 sm:px-3">
      <div className="rounded-[28px] bg-sign text-white sm:rounded-[36px]">
        <div className="wrap grid gap-10 py-16 lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-20 lg:py-24">
          <div className="on-dark">
            <h2 className="max-w-[16ch] text-[clamp(2rem,3.9vw,3.4rem)] leading-[1.06]">Ask us what’s open today</h2>
            <a
              href={business.phoneHref}
              className="mt-8 block w-fit font-display text-[clamp(2.7rem,7vw,5.6rem)] leading-none font-semibold tracking-[-0.04em] whitespace-nowrap underline-offset-8 hover:underline hover:decoration-4"
            >
              {business.phone}
            </a>
            <dl className="mt-10 grid max-w-xl gap-3 sm:text-lg">
              {[
                [
                  'Email',
                  <a href={`mailto:${business.email}`} className="break-all underline underline-offset-4">
                    {business.email}
                  </a>,
                ],
                ['Address', `${business.street}, ${business.cityLine}`],
                ['Gate', 'Customer access 24 hours a day, 7 days a week'],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-[68px_1fr] gap-3 sm:grid-cols-[84px_1fr]">
                  <dt>{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="rounded-3xl bg-white p-6 text-ink sm:p-8">
            <h3 className="text-2xl">Get on the list</h3>
            <p className="mt-2 mb-6 leading-relaxed text-muted">
              Three quick answers and we’ll tell you what’s open, or add you to the waitlist.
            </p>
            <LeadForm source="footer" needAs="text" />
          </div>
        </div>
      </div>
    </section>
  )
}
