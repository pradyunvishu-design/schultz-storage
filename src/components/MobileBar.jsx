import { Phone } from 'lucide-react'
import { useCatalog } from '../lib/catalog'

export default function MobileBar({ onCheck }) {
  const { business } = useCatalog()
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-2 gap-2 bg-white p-3 shadow-[0_-6px_24px_rgb(0_0_0/0.1)] pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
      <a href={business.phoneHref} className="btn btn-soft">
        <Phone size={18} aria-hidden="true" /> Call
      </a>
      <button type="button" onClick={onCheck} className="btn btn-red">
        Check Availability
      </button>
    </div>
  )
}
