import { useEffect, useState } from 'react'
import Header from './components/Header'
import Hero from './components/Hero'
import Commercial from './components/Commercial'
import Explorer from './components/Explorer'
import Property from './components/Property'
import Location from './components/Location'
import Faq from './components/Faq'
import Contact from './components/Contact'
import Footer from './components/Footer'
import InquiryModal from './components/InquiryModal'
import Assistant from './components/Assistant'
import MobileBar from './components/MobileBar'
import { CatalogProvider, useCatalog } from './lib/catalog'
import { trackEvent } from './lib/track'

function PublicSite() {
  const { live, announcement } = useCatalog()
  // null | { kind: 'commercial' | 'unit' | 'general', unitId?, details? }
  const [inquiry, setInquiry] = useState(null)
  // Shared by the hero search and the size finder, so one continues where the other left off.
  const [need, setNeed] = useState({ kind: 'commercial', length: 36 })
  const reserve = (unitId) => setInquiry({ kind: unitId ? 'unit' : 'general', unitId })

  // One cookieless page view per live page load (never sent when the visitor has GPC/DNT on).
  useEffect(() => {
    if (live) trackEvent('page_view')
  }, [live])

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:bg-white focus:px-4 focus:py-3"
      >
        Skip to content
      </a>
      {announcement && (
        <div role="status" className="on-dark bg-slate px-5 py-2.5 text-center text-sm font-medium text-white">
          {announcement}
        </div>
      )}
      <Header onCheck={() => reserve()} />
      <main id="main">
        <Hero onCommercial={() => setInquiry({ kind: 'commercial' })} onNeed={setNeed} onReserve={reserve} />
        <Commercial onInquire={(extra) => setInquiry({ kind: 'commercial', ...extra })} />
        <Explorer need={need} onNeed={setNeed} onReserve={reserve} />
        <Property />
        <Location />
        <Faq />
        <Contact />
      </main>
      <Footer />
      <MobileBar onCheck={() => reserve()} />
      <Assistant />
      <InquiryModal inquiry={inquiry} onClose={() => setInquiry(null)} />
    </>
  )
}

export default function App() {
  return (
    <CatalogProvider>
      <PublicSite />
    </CatalogProvider>
  )
}
