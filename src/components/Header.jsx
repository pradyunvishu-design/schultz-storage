import { useEffect, useState } from 'react'
import { Menu, Phone, X } from 'lucide-react'
import { nav } from '../data/site'
import { useCatalog } from '../lib/catalog'

/* Marks the nav link for whichever section crosses the upper third of the screen. */
function useActiveSection() {
  const [active, setActive] = useState(null)
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => setActive((now) => (e.isIntersecting ? `#${e.target.id}` : now === `#${e.target.id}` ? null : now))),
      { rootMargin: '-33% 0px -66% 0px' },
    )
    nav.forEach(([, href]) => observer.observe(document.querySelector(href)))
    return () => observer.disconnect()
  }, [])
  return active
}

export default function Header({ onCheck }) {
  const { business } = useCatalog()
  const [open, setOpen] = useState(false)
  const active = useActiveSection()

  return (
    <header style={{ viewTransitionName: 'site-header' }} className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm">
      <div className="wrap flex h-[76px] items-center gap-6">
        <a href="#main" className="shrink-0" aria-label="Schultz Storage, back to top">
          <img src="/schultz-logo-mark.png" alt="Schultz Boat & RV Storage" width="900" height="316" className="h-12 w-auto" />
        </a>
        <nav aria-label="Main" className="mx-auto hidden gap-1 lg:flex">
          {nav.map(([label, href]) => (
            <a
              key={href}
              href={href}
              aria-current={active === href ? 'location' : undefined}
              className="rounded-full px-4 py-2 text-[15px] font-medium transition-colors hover:bg-paper aria-[current]:bg-tile"
            >
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 lg:ml-0 lg:gap-5">
          <a href={business.phoneHref} className="hidden items-center gap-2 text-[15px] font-medium hover:text-sign xl:flex">
            <Phone size={16} aria-hidden="true" />
            {business.phone}
          </a>
          <a href="/admin" className="btn btn-soft px-4">
            Admin
          </a>
          <button type="button" onClick={onCheck} className="btn btn-red hidden sm:inline-flex">
            Check Availability
          </button>
          <button
            type="button"
            className="-mr-2 grid size-12 place-items-center rounded-full lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label="Mobile" className="absolute inset-x-0 bg-white px-5 pt-2 pb-6 shadow-xl lg:hidden">
          {nav.map(([label, href]) => (
            <a key={href} href={href} onClick={() => setOpen(false)} className="block py-3 font-display text-2xl font-semibold tracking-tight">
              {label}
            </a>
          ))}
          <a href="/admin" onClick={() => setOpen(false)} className="block py-3 font-display text-2xl font-semibold tracking-tight">
            Admin
          </a>
        </nav>
      )}
    </header>
  )
}
