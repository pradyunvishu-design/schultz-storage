import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Search, X } from 'lucide-react'
import { parseNeed, recommend } from '../lib/finder'
import UnitPlan from './UnitPlan'

const examples = [
  '28 ft travel trailer',
  'Contractor tools and a work van',
  'Furniture from a two-bedroom',
  '24 ft boat on a trailer',
]

export default function NeedSearch({ onNeed, onReserve }) {
  const [text, setText] = useState('')
  const [example, setExample] = useState(0)
  const [open, setOpen] = useState(false)
  const panel = useRef(null)
  const need = parseNeed(text)
  const match = need && recommend(need)

  useEffect(() => {
    if (text) return
    const t = setInterval(() => setExample((i) => (i + 1) % examples.length), 2600)
    return () => clearInterval(t)
  }, [text])

  const showPanel = open && text.trim().length > 1

  // On a phone the result card is taller than the space above the sticky Call bar.
  useEffect(() => {
    if (!showPanel || !panel.current || window.innerWidth >= 768) return
    const rect = panel.current.getBoundingClientRect()
    const limit = window.innerHeight - 148
    if (rect.bottom > limit) {
      window.scrollBy({ top: rect.bottom - limit, behavior: 'smooth' })
    }
  }, [showPanel, text, match?.title])

  function goToSizes() {
    if (need) onNeed(need)
    setOpen(false)
    document.querySelector('#units').scrollIntoView()
  }

  return (
    <div className="relative min-w-0" id="need-search">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          goToSizes()
        }}
        className="flex h-16 w-full min-w-0 items-center gap-2 rounded-full bg-tile pr-2 pl-4 transition-shadow focus-within:bg-white focus-within:shadow-[0_0_0_2px_var(--color-ink)] sm:gap-3 sm:pl-5"
      >
        <Search size={20} className="shrink-0 text-muted" aria-hidden="true" />
        <label htmlFor="need" className="sr-only">
          What are you storing?
        </label>
        <input
          id="need"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
          placeholder={`Try “${examples[example]}”`}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted sm:text-[17px]"
        />
        {text && (
          <button
            type="button"
            onClick={() => setText('')}
            aria-label="Clear"
            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-tile"
          >
            <X size={18} />
          </button>
        )}
        <button
          type="submit"
          aria-label="See matching sizes"
          className="grid size-12 shrink-0 place-items-center rounded-full bg-ink text-white transition-colors hover:bg-sign"
        >
          <ArrowRight size={20} />
        </button>
      </form>

      {showPanel && (
        <div
          ref={panel}
          className="rise absolute inset-x-0 top-[calc(100%+0.6rem)] z-20 rounded-3xl bg-white p-4 shadow-[0_18px_60px_-12px_rgb(0_0_0/0.35)] sm:p-6"
          aria-live="polite"
        >
          {match ? (
            <>
              <div className="grid gap-x-7 gap-y-3 sm:grid-cols-[0.8fr_1fr] sm:items-center">
                <UnitPlan unit={match.unit} depth={match.depth} itemLength={need.length} />
                <div>
                  <p className="font-display text-2xl font-semibold tracking-tight">{match.title}</p>
                  <p className="mt-1 text-[15px] text-muted">
                    Based on {need.length} ft. {match.note}
                  </p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => onReserve(match.unit.id)} className="btn btn-red max-sm:flex-1">
                  Check this size
                </button>
                <button type="button" onClick={goToSizes} className="btn btn-soft max-sm:flex-1">
                  Adjust the length
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="font-display text-xl font-semibold tracking-tight">
                {need ? 'Longer than our deepest unit' : 'Tell us a little more'}
              </p>
              <p className="mt-1 text-[15px] text-muted">
                {need
                  ? "Our deepest unit is 80'. Ask us and we’ll work out what’s possible."
                  : 'Add what it is or how long it is, like “30 ft boat” or “office furniture”.'}
              </p>
              {need && (
                <button type="button" onClick={() => onReserve()} className="btn btn-red mt-4">
                  Ask us
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
