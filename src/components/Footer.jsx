import { nav } from '../data/site'
import { useCatalog } from '../lib/catalog'

export default function Footer() {
  const { business } = useCatalog()
  return (
    <footer className="bg-white pb-36 md:pb-0">
      <div className="wrap flex flex-col gap-8 py-10 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-5">
          <img src="/schultz-logo-mark.png" alt="Schultz Boat & RV Storage" width="900" height="316" loading="lazy" className="h-16 w-auto" />
          <p className="text-sm leading-relaxed text-muted">
            Family-owned and operated
            <br />
            in Richmond, Texas
          </p>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-1 text-[15px] font-medium">
          {nav.map(([label, href]) => (
            <a key={href} href={href} className="py-2 hover:text-sign">
              {label}
            </a>
          ))}
          <a href={business.tenantPortal} target="_blank" rel="noreferrer" className="py-2 hover:text-sign">
            Customer Portal
          </a>
          <a href="/inbox.html" className="py-2 hover:text-sign">
            Office inbox
          </a>
          <a href="/admin" className="py-2 hover:text-sign">
            Admin
          </a>
        </nav>
      </div>
      <div>
        <p className="wrap pt-0 pb-7 text-sm text-muted">© {new Date().getFullYear()} Schultz Storage. All rights reserved.</p>
      </div>
    </footer>
  )
}
