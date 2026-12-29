import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { useCatalog } from '../lib/catalog'
import { statuses } from '../data/site'
import { trackEvent } from '../lib/track'
import LeadForm from './LeadForm'

function copyFor({ kind, unitId, details }, units) {
  if (kind === 'commercial') {
    return {
      title: 'Commercial space inquiry',
      intro: "Tell us about your business and we’ll set up a time to walk a unit with you.",
      unitId: unitId ?? units.find((u) => u.category === 'commercial')?.id ?? '',
      details,
      detailsLabel: 'What your business does, and a good day to tour',
      submitLabel: 'Request a tour',
    }
  }
  if (kind === 'unit') {
    const unit = units.find((u) => u.id === unitId)
    if (unit) {
      return {
        title: `${unit.name}, ${unit.dims}`,
        intro:
          {
            available: 'This size is open right now. Send a request and we’ll confirm availability and next steps.',
            limited: 'This size is limited. Leave your details and we’ll confirm whether one is open for you.',
            waitlist: "Leave your details and we’ll contact you when this size opens up.",
            call: "Leave your details and we’ll come back with pricing and what’s open.",
          }[unit.status] ?? "Leave your details and we’ll come back with pricing and what’s open.",
        unitId,
        detailsLabel: 'Anything we should know',
        submitLabel: statuses[unit.status]?.action ?? 'Send request',
      }
    }
  }
  return {
    title: 'Check availability',
    intro: "Pick a unit type and we’ll tell you what’s open.",
    detailsLabel: 'Anything we should know',
    submitLabel: 'Check availability',
  }
}

export default function InquiryModal({ inquiry, onClose }) {
  const ref = useRef(null)
  const { units } = useCatalog()

  useEffect(() => {
    if (!inquiry) return
    if (ref.current && !ref.current.open) ref.current.showModal()
    if (inquiry.unitId) trackEvent('listing_view', { listingId: inquiry.unitId })
  }, [inquiry])

  if (!inquiry) return null
  const { title, intro, ...form } = copyFor(inquiry, units)

  return (
    <dialog
      ref={ref}
      aria-labelledby="inquiry-title"
      onClose={onClose}
      onMouseDown={(e) => e.target === ref.current && ref.current.close()}
      className="rise m-auto max-h-[calc(100dvh-2rem)] w-[min(520px,calc(100vw-2rem))] overflow-y-auto rounded-3xl bg-white p-0 text-ink"
    >
      <div className="p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <h2 id="inquiry-title" className="text-2xl leading-tight">
            {title}
          </h2>
          <button type="button" onClick={() => ref.current.close()} aria-label="Close" className="-mt-2 -mr-3 grid size-11 shrink-0 place-items-center rounded-full hover:bg-tile">
            <X />
          </button>
        </div>
        <p className="mt-2 mb-6 leading-relaxed text-muted">{intro}</p>
        <LeadForm key={inquiry.unitId || inquiry.kind || 'general'} source={inquiry.kind} {...form} />
      </div>
    </dialog>
  )
}
